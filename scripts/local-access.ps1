# Single-account Windows installation. Run from a trusted, stopped checkout.
[CmdletBinding()]
param(
    [ValidateSet('Preview', 'Verify', 'Apply', 'Restore', 'Test')]
    [string]$Mode = 'Preview',
    [string]$BackupPath
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$project = [IO.DirectoryInfo]::new((Join-Path $PSScriptRoot '..'))
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
if ($PSVersionTable.PSEdition -eq 'Desktop') { Add-Type -AssemblyName System.Security }
$trusted = @($user.Value, 'S-1-5-18', 'S-1-5-32-544')
$sections = [Security.AccessControl.AccessControlSections]'Owner,Access'
$inherit = [Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit'

function Stop-AccessCheck([string]$Reason) {
    $failure = [InvalidOperationException]::new($Reason)
    $failure.Data['accessReport'] = $Reason
    throw $failure
}

function Get-LocalDacl([IO.FileSystemInfo]$Item) {
    if ($Item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        Stop-AccessCheck 'Unexpected link.'
    }
    if ($Item -is [IO.DirectoryInfo]) {
        return [Security.AccessControl.DirectorySecurity]::new($Item.FullName, $sections)
    }
    return [Security.AccessControl.FileSecurity]::new($Item.FullName, $sections)
}

function Get-AccessText($Acl) {
    return $Acl.GetSecurityDescriptorSddlForm('Access')
}

function New-PrivateDacl {
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($id in $trusted) {
        $sid = [Security.Principal.SecurityIdentifier]::new($id)
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
            $sid, 'FullControl', $inherit, 'None', 'Allow'
        ))
    }
    return $acl
}

function Assert-AccessRules($Acl, [bool]$IsRoot, [bool]$Directory, [bool]$Private) {
    if (!$Acl.AreAccessRulesCanonical -or $Acl.AreAccessRulesProtected -ne ($IsRoot -and $Private)) {
        Stop-AccessCheck 'Unexpected protection or rule order.'
    }
    $rules = $Acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
    if (!$rules.Count) { Stop-AccessCheck 'Missing access rules.' }

    $seen = @{}
    foreach ($rule in $rules) {
        $explicit = $IsRoot -and $Private
        if ($rule.AccessControlType -ne 'Allow' -or $rule.IsInherited -eq $explicit) {
            Stop-AccessCheck 'Custom rules require manual review.'
        }
        if ($Private) {
            $id = $rule.IdentityReference.Value
            if ($id -notin $trusted -or $rule.FileSystemRights -ne 'FullControl' -or
                $rule.PropagationFlags -ne 'None' -or ($Directory -and $rule.InheritanceFlags -ne $inherit)) {
                Stop-AccessCheck 'Unexpected private access rule.'
            }
            $seen[$id] = $true
        }
    }
    if ($Private -and $seen.Count -ne $trusted.Count) {
        Stop-AccessCheck 'Required access rule missing.'
    }
}

function Assert-LocalTree([IO.DirectoryInfo]$Root, [bool]$Private) {
    $linkCheck = Join-Path $PSScriptRoot 'local-access-links.mjs'
    $result = & node.exe $linkCheck $Root.FullName 2> $null
    if ($LASTEXITCODE -ne 0 -or $result -isnot [string] -or $result -cne 'links-ok') {
        Stop-AccessCheck 'Cannot validate paths, links and hard links.'
    }

    $workspace = [IO.Path]::Combine($Root.FullName, 'node_modules', '@discord-music-bot', 'web')
    $pending = [Collections.Generic.Stack[IO.FileSystemInfo]]::new()
    $pending.Push($Root)
    $count = 0
    while ($pending.Count) {
        $item = $pending.Pop()
        if ($item.FullName -eq $workspace -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            continue
        }
        $acl = Get-LocalDacl $item
        if ($acl.GetOwner([Security.Principal.SecurityIdentifier]) -ne $user) {
            Stop-AccessCheck 'Another account owns a project object.'
        }
        $directory = $item -is [IO.DirectoryInfo]
        Assert-AccessRules $acl ($item.FullName -eq $Root.FullName) $directory $Private
        $count++
        if ($directory) {
            foreach ($child in $item.EnumerateFileSystemInfos()) { $pending.Push($child) }
        }
    }
    Write-Output "Checked objects: $count"
}

function Set-RootDacl([IO.DirectoryInfo]$Root, [string]$Expected, [string]$Target) {
    $current = Get-LocalDacl $Root
    if ((Get-AccessText $current) -cne $Expected) { Stop-AccessCheck 'Root permissions changed.' }
    $current.SetSecurityDescriptorSddlForm($Target, 'Access')
    if ($PSVersionTable.PSEdition -eq 'Desktop') {
        $Root.SetAccessControl($current)
    } else {
        [IO.FileSystemAclExtensions]::SetAccessControl($Root, $current)
    }
}

function Invoke-AccessChange([IO.DirectoryInfo]$Root, [string]$Previous, [string]$Target, [bool]$Restrict) {
    try {
        Set-RootDacl $Root $Previous $Target
        $after = Get-LocalDacl $Root
        if (!$Restrict -and (Get-AccessText $after) -cne $Target) { Stop-AccessCheck 'Restore mismatch.' }
        Assert-LocalTree $Root $Restrict
    } catch {
        try {
            $current = Get-LocalDacl $Root
            $actual = Get-AccessText $current
            if ($actual -cne $Previous) {
                # Never overwrite unrelated changes made during verification.
                if ($Restrict) { Assert-AccessRules $current $true $true $true }
                elseif ($actual -cne $Target) { Stop-AccessCheck 'Concurrent changes.' }
                Set-RootDacl $Root $actual $Previous
            }
            if ((Get-AccessText (Get-LocalDacl $Root)) -cne $Previous) {
                Stop-AccessCheck 'Rollback mismatch.'
            }
            Assert-LocalTree $Root (!$Restrict)
        } catch {
            Stop-AccessCheck 'Rollback NOT confirmed. Keep the backup and check permissions manually.'
        }
        Stop-AccessCheck 'Change not confirmed. Previous permissions verified.'
    }
}

function Test-LocalAccess {
    $base = [IO.Path]::GetTempPath()
    $path = [IO.Path]::Combine($base, 'discord-music-access-' + [guid]::NewGuid().ToString('N'))
    $testRoot = New-Item -ItemType Directory -Path $path
    $old = [IO.Path]::Combine($path, 'before.tmp')
    $new = [IO.Path]::Combine($path, 'after.tmp')
    $backup = [IO.FileInfo]::new($path + '.acl')
    $created = $false
    try {
        [IO.File]::WriteAllText($old, 'test')
        $before = Get-AccessText (Get-LocalDacl $testRoot)
        $parent = Get-AccessText (Get-LocalDacl $testRoot.Parent)
        Assert-LocalTree $testRoot $false
        Save-AccessBackup $backup $testRoot $parent $before
        $created = $true
        $restore = Read-AccessBackup $backup $testRoot $parent
        if ($restore -cne $before) { Stop-AccessCheck 'Backup mismatch.' }
        Invoke-AccessChange $testRoot $before (Get-AccessText (New-PrivateDacl)) $true
        [IO.File]::WriteAllText($new, 'test')
        Assert-LocalTree $testRoot $true
        Invoke-AccessChange $testRoot (Get-AccessText (Get-LocalDacl $testRoot)) $restore $false
    } finally {
        if ($created) { [IO.File]::Delete($backup.FullName) }
        [IO.File]::Delete($old)
        [IO.File]::Delete($new)
        [IO.Directory]::Delete($path, $false)
    }
    Write-Output 'TEST OK: protected backup, existing file, new file and restore.'
}

function Save-AccessBackup([IO.FileInfo]$File, [IO.DirectoryInfo]$Root, [string]$ParentDacl, [string]$Original) {
    $record = @{ version = 1; folder = $Root.FullName; parent = $ParentDacl; dacl = $Original }
    $bytes = [Text.Encoding]::UTF8.GetBytes(($record | ConvertTo-Json -Compress))
    $protected = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, 'CurrentUser')
    $stream = $File.Open([IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try {
        $stream.Write($protected, 0, $protected.Length)
        $stream.Flush($true)
    } finally {
        $stream.Dispose()
    }
}

function Read-AccessBackup([IO.FileInfo]$File, [IO.DirectoryInfo]$Root, [string]$ParentDacl) {
    $File.Refresh()
    if (!$File.Exists -or $File.Length -gt 65536 -or
        ($File.Attributes -band [IO.FileAttributes]::ReparsePoint)) { Stop-AccessCheck 'Invalid backup.' }
    $protected = [IO.File]::ReadAllBytes($File.FullName)
    $bytes = [Security.Cryptography.ProtectedData]::Unprotect($protected, $null, 'CurrentUser')
    $record = [Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json
    if ($record.version -ne 1 -or $record.folder -cne $Root.FullName -or
        $record.parent -cne $ParentDacl) { Stop-AccessCheck 'Wrong project or changed parent.' }
    $saved = [Security.AccessControl.DirectorySecurity]::new()
    $saved.SetSecurityDescriptorSddlForm($record.dacl, 'Access')
    Assert-AccessRules $saved $true $true $false
    return Get-AccessText $saved
}

function Invoke-ProjectAccess {
    if ($Mode -eq 'Test') {
        Test-LocalAccess
        return
    }
    if (!$project.Parent -or $project.FullName -eq [Environment]::GetFolderPath('UserProfile') -or
        !(Test-Path -LiteralPath (Join-Path $project.FullName '.env.example') -PathType Leaf) -or
        !(Test-Path -LiteralPath (Join-Path $project.FullName 'src/server.ts') -PathType Leaf)) {
        Stop-AccessCheck 'Project root not recognized.'
    }
    $initial = Get-LocalDacl $project
    $before = Get-AccessText $initial
    $private = $initial.AreAccessRulesProtected
    Assert-LocalTree $project $private
    if ($private) {
        Write-Output 'PRIVATE: current account, SYSTEM and Administrators.'
    } else {
        Write-Output 'INHERITED: Apply restricts the entire project and new files to the current user, SYSTEM and Administrators.'
    }
    if ($Mode -eq 'Preview') { return }
    if ($Mode -eq 'Verify') {
        if (!$private) { Stop-AccessCheck 'Project still inherits permissions.' }
        return
    }
    if ($Mode -eq 'Apply' -and $private) { return }
    if ($Mode -eq 'Restore' -and !$private) { Stop-AccessCheck 'No managed restrictions.' }
    if (!$BackupPath -or $BackupPath -notmatch '^[A-Za-z]:\\[^:]+\.acl$') {
        Stop-AccessCheck 'Specify a local backup path ending in .acl.'
    }

    $file = [IO.FileInfo]::new($BackupPath)
    for ($dir = $file.Directory; $dir; $dir = $dir.Parent) {
        if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            Stop-AccessCheck 'Backup directory must exist and cannot use a link.'
        }
    }
    if ($file.FullName.StartsWith($project.FullName + '\', [StringComparison]::OrdinalIgnoreCase)) {
        Stop-AccessCheck 'Backup must be outside the project.'
    }
    $parent = Get-AccessText (Get-LocalDacl $project.Parent)
    if ($Mode -eq 'Apply') {
        if ($file.Exists) { Stop-AccessCheck 'Backup already exists. Choose a new file.' }
        Test-LocalAccess
        Save-AccessBackup $file $project $parent $before
        if ((Read-AccessBackup $file $project $parent) -cne $before) { Stop-AccessCheck 'Backup mismatch.' }
        $target = Get-AccessText (New-PrivateDacl)
    } else {
        $target = Read-AccessBackup $file $project $parent
    }
    if ((Get-AccessText (Get-LocalDacl $project.Parent)) -cne $parent) {
        Stop-AccessCheck 'Parent permissions changed.'
    }
    Invoke-AccessChange $project $before $target ($Mode -eq 'Apply')
    Write-Output "$Mode OK"
}

try {
    Invoke-ProjectAccess
} catch {
    # Never print raw exception text, local paths, account names or descriptors.
    $reason = $_.Exception.Data['accessReport']
    if (!$reason) { $reason = 'Cannot complete the operation. Check access and backup. Verify before restarting.' }
    [Console]::Error.WriteLine("Access check failed ($Mode). $reason")
    exit 1
}
