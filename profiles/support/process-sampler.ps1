param([Parameter(Mandatory=$true)][int]$TargetProcessId)
$ErrorActionPreference = 'Stop'
$proc = $null
try {
    # Holding this handle keeps final CPU counters available after the child exits.
    $proc = [System.Diagnostics.Process]::GetProcessById($TargetProcessId)
    $null = $proc.Handle
    Write-Output '{"kind":"ready"}'
    do {
        $proc.Refresh()
        $ended = $proc.HasExited
        $sample = @{
            kind = 'sample'
            ended = $ended
            cpuMs = $proc.TotalProcessorTime.TotalMilliseconds
            workingSetBytes = $(if ($ended) { $null } else { $proc.WorkingSet64 })
            privateBytes = $(if ($ended) { $null } else { $proc.PrivateMemorySize64 })
        }
        Write-Output ($sample | ConvertTo-Json -Compress)
        if (-not $ended) { Start-Sleep -Milliseconds 100 }
    } until ($ended)
} catch {
    Write-Output '{"kind":"unavailable"}'
    exit 1
} finally {
    if ($null -ne $proc) { $proc.Dispose() }
}
