param([string]$ArchivePath)
$ErrorActionPreference = 'Stop'
if (-not [Environment]::Is64BitOperatingSystem -or $env:OS -ne 'Windows_NT') { throw 'This pinned pilot build requires Windows x64.' }

function Get-PinnedSha256([string]$LiteralFile) {
  $inputStream = [System.IO.File]::OpenRead($LiteralFile)
  $hasher = [System.Security.Cryptography.SHA256]::Create()
  try { return ([BitConverter]::ToString($hasher.ComputeHash($inputStream))).Replace('-', '').ToLowerInvariant() }
  finally { $hasher.Dispose(); $inputStream.Dispose() }
}

$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$targetRoot = [System.IO.Path]::GetFullPath((Join-Path $projectRoot 'tools/ffmpeg'))
if (-not $targetRoot.StartsWith($projectRoot + [System.IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid target path.' }
$binaryPath = [System.IO.Path]::Combine($targetRoot, 'ffmpeg-9.1-essentials_build/bin/ffmpeg.exe')
$binaryHash = 'ed8f66cb877087a96f5bbb40a2944f0e764f2ad8870d5cb647360d912e62bc07'
if ([System.IO.File]::Exists($binaryPath)) {
  if ((Get-PinnedSha256 $binaryPath) -ne $binaryHash) { throw 'Existing FFmpeg checksum mismatch.' }
  [Console]::WriteLine('Pinned FFmpeg 9.1 is ready.')
  exit 0
}
[void][System.IO.Directory]::CreateDirectory($targetRoot)
if (-not $ArchivePath) {
  $ArchivePath = [System.IO.Path]::Combine($targetRoot, 'ffmpeg-9.1-essentials_build.zip')
  if (-not [System.IO.File]::Exists($ArchivePath)) {
    [void][Reflection.Assembly]::LoadWithPartialName('System.Net.Http')
    $downloadClient = [System.Net.Http.HttpClient]::new()
    $downloadClient.Timeout = [TimeSpan]::FromSeconds(180)
    $downloadCancel = [System.Threading.CancellationTokenSource]::new(180000)
    $downloadResponse = $null
    $downloadInput = $null
    $downloadOutput = $null
    try {
      [Console]::WriteLine('Downloading pinned FFmpeg 9.1 archive...')
      $downloadResponse = $downloadClient.GetAsync('https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.1-essentials_build.zip', [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead, $downloadCancel.Token).GetAwaiter().GetResult()
      [void]$downloadResponse.EnsureSuccessStatusCode()
      $downloadInput = $downloadResponse.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
      $downloadOutput = [System.IO.File]::Create($ArchivePath)
      [void]$downloadInput.CopyToAsync($downloadOutput, 81920, $downloadCancel.Token).GetAwaiter().GetResult()
    } finally {
      if ($downloadOutput) { $downloadOutput.Dispose() }
      if ($downloadInput) { $downloadInput.Dispose() }
      if ($downloadResponse) { $downloadResponse.Dispose() }
      $downloadCancel.Dispose()
      $downloadClient.Dispose()
    }
  }
}
if ((Get-PinnedSha256 $ArchivePath) -ne 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd') { throw 'FFmpeg archive checksum mismatch.' }
[void][Reflection.Assembly]::LoadWithPartialName('System.IO.Compression.FileSystem')
[System.IO.Compression.ZipFile]::ExtractToDirectory($ArchivePath, $targetRoot)
if ((Get-PinnedSha256 $binaryPath) -ne $binaryHash) { throw 'Extracted FFmpeg checksum mismatch.' }
[Console]::WriteLine('Pinned FFmpeg 9.1 installed in tools/ffmpeg; no global configuration changed.')
