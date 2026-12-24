$ErrorActionPreference = 'Stop'
$key = 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\ru.sto1en.music_enhancer_updater'
if (Test-Path $key) { Remove-Item -LiteralPath $key }
$dir = Join-Path $env:LOCALAPPDATA 'MusicEnhancer\NativeUpdater'
if (Test-Path $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
Write-Host 'Music Enhancer Native Messaging registration removed.'
