# Registers Murmur Chrome Native Messaging host (HKCU, zero admin required).
$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$HostName = "com.murmur.tts"
$ExtensionId = "omjcjokofgghheaaclajfnhickfnadom"

$WrapperBat = Join-Path $RepoRoot "engine\murmur_native_host.bat"
$ManifestOut = Join-Path $RepoRoot "engine\com.murmur.tts.json"
$RegRoots = @(
    "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName",
    "HKCU:\Software\Chromium\NativeMessagingHosts\$HostName",
    "HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\$HostName",
    "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$HostName"
)

$ManifestObj = @{
    name            = $HostName
    description     = "Murmur Local Kokoro-82M TTS Native Messaging Host"
    path            = $WrapperBat
    type            = "stdio"
    allowed_origins = @("chrome-extension://$ExtensionId/")
}

$ManifestJson = $ManifestObj | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($ManifestOut, $ManifestJson, [System.Text.UTF8Encoding]::new($false))

foreach ($RegPath in $RegRoots) {
    if (-not (Test-Path $RegPath)) {
        New-Item -Path $RegPath -Force | Out-Null
    }
    Set-ItemProperty -Path $RegPath -Name "(Default)" -Value $ManifestOut
}

Write-Host "Registered Native Messaging Host ($HostName) at:"
$RegRoots | ForEach-Object { Write-Host "  $_" }
Write-Host "  Manifest    : $ManifestOut"
Write-Host "  Allowed Ext : chrome-extension://$ExtensionId/"
