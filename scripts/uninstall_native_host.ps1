# Unregisters Murmur Chrome Native Messaging host cleanly.
$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$HostName = "com.murmur.tts"
$ManifestOut = Join-Path $RepoRoot "engine\com.murmur.tts.json"
$RegRoots = @(
    "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName",
    "HKCU:\Software\Chromium\NativeMessagingHosts\$HostName",
    "HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\$HostName",
    "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$HostName"
)

foreach ($RegPath in $RegRoots) {
    if (Test-Path $RegPath) {
        Remove-Item -Path $RegPath -Recurse -Force
        Write-Host "Removed registry key: $RegPath"
    }
}

if (Test-Path $ManifestOut) {
    Remove-Item -Path $ManifestOut -Force
    Write-Host "Removed host manifest: $ManifestOut"
}
