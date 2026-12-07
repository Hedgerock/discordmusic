param([string]$BinaryPath)
$ErrorActionPreference = 'Stop'
if (-not [Environment]::Is64BitOperatingSystem -or $env:OS -ne 'Windows_NT') { throw 'This pinned source probe requires Windows x64.' }

function Get-PinnedSha256([string]$LiteralFile) {
    $inputStream = [System.IO.File]::OpenRead($LiteralFile)
    $hasher = [System.Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($hasher.ComputeHash($inputStream))).Replace('-', '').ToLowerInvariant() }
    finally { $hasher.Dispose(); $inputStream.Dispose() }
}

$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$targetRoot = [System.IO.Path]::GetFullPath((Join-Path $projectRoot 'tools/yt-dlp'))
if (-not $targetRoot.StartsWith($projectRoot + [System.IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid target path.' }
$target = [System.IO.Path]::Combine($targetRoot, 'yt-dlp.exe')
$hash = 'ac8abef21e2c2a6a341cff7969b05497aad40390b22beb5ab1bd1cdcf8792df5'
if ([System.IO.File]::Exists($target)) {
    if ((Get-PinnedSha256 $target) -ne $hash) { throw 'Existing yt-dlp checksum mismatch.' }
    [Console]::WriteLine('Pinned yt-dlp 2026.12.06 is ready.')
    exit 0
}
[void][System.IO.Directory]::CreateDirectory($targetRoot)
$download = [System.IO.Path]::Combine($targetRoot, 'yt-dlp.download')
if ($BinaryPath) {
    $BinaryPath = [System.IO.Path]::GetFullPath($BinaryPath)
    if ((Get-PinnedSha256 $BinaryPath) -ne $hash) { throw 'Provided yt-dlp checksum mismatch.' }
    [System.IO.File]::Copy($BinaryPath, $target, $false)
} else {
    [void][Reflection.Assembly]::LoadWithPartialName('System.Net.Http')
    $downloadClient = [System.Net.Http.HttpClient]::new()
    $downloadClient.Timeout = [TimeSpan]::FromSeconds(120)
    $downloadCancel = [System.Threading.CancellationTokenSource]::new(120000)
    $downloadResponse = $null
    $downloadInput = $null
    $downloadOutput = $null
    try {
        [Console]::WriteLine('Downloading pinned yt-dlp 2026.12.06...')
        $downloadResponse = $downloadClient.GetAsync('https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.06/yt-dlp.exe', [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead, $downloadCancel.Token).GetAwaiter().GetResult()
        [void]$downloadResponse.EnsureSuccessStatusCode()
        $downloadInput = $downloadResponse.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
        $downloadOutput = [System.IO.File]::Create($download)
        $downloadBuffer = New-Object byte[] 81920
        $downloadTotal = 0
        while (($downloadCount = $downloadInput.ReadAsync($downloadBuffer, 0, $downloadBuffer.Length, $downloadCancel.Token).GetAwaiter().GetResult()) -gt 0) {
            $downloadTotal += $downloadCount
            if ($downloadTotal -gt 25000000) { throw 'yt-dlp download size limit exceeded.' }
            [void]$downloadOutput.WriteAsync($downloadBuffer, 0, $downloadCount, $downloadCancel.Token).GetAwaiter().GetResult()
        }
    } finally {
        if ($downloadOutput) { $downloadOutput.Dispose() }
        if ($downloadInput) { $downloadInput.Dispose() }
        if ($downloadResponse) { $downloadResponse.Dispose() }
        $downloadCancel.Dispose()
        $downloadClient.Dispose()
    }
    if ((Get-PinnedSha256 $download) -ne $hash) { throw 'Downloaded yt-dlp checksum mismatch.' }
    [System.IO.File]::Move($download, $target)
}
if ((Get-PinnedSha256 $target) -ne $hash) { throw 'Installed yt-dlp checksum mismatch.' }
[Console]::WriteLine('Pinned yt-dlp installed in tools/yt-dlp; no global configuration changed.')
