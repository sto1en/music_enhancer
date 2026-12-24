param([string]$ExtensionId = "oidgjkcoilgcbpbmmpeclbhkapepdkjp")
$ErrorActionPreference = 'Stop'
if ($ExtensionId -cnotmatch '^[a-p]{32}$') { throw 'Enter the extension ID shown on edge://extensions.' }
$tools = $PSScriptRoot
$homeDir = Join-Path $env:LOCALAPPDATA 'MusicEnhancer\NativeUpdater'
New-Item -ItemType Directory -Force -Path $homeDir | Out-Null
$exe = Join-Path $homeDir 'NativeUpdater.exe'
$source = Join-Path $tools 'NativeUpdater.cs'
# Windows PowerShell 5.1 ships with the .NET Framework compiler.
$tmp = Join-Path $homeDir ('NativeUpdater-' + [guid]::NewGuid().ToString('N') + '.exe')
Add-Type -Path $source -ReferencedAssemblies 'System.Web.Extensions.dll' -OutputAssembly $tmp -OutputType ConsoleApplication
Move-Item -LiteralPath $tmp -Destination $exe -Force
$origin = "chrome-extension://$ExtensionId/"
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path $homeDir 'host-config.json'), (@{tools=$tools;origin=$origin} | ConvertTo-Json), $utf8)
$manifest = Join-Path $homeDir 'host-manifest.json'
[IO.File]::WriteAllText($manifest, (@{name='ru.sto1en.music_enhancer_updater';description='Music Enhancer local updater';path=$exe;type='stdio';allowed_origins=@($origin)} | ConvertTo-Json -Depth 4), $utf8)
$key = 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\ru.sto1en.music_enhancer_updater'
New-Item -Path $key -Force | Out-Null
Set-Item -Path $key -Value $manifest
Write-Host "Registered Music Enhancer updater for $ExtensionId"
Write-Host 'Start the existing Music Enhancer Dev tray and reload the extension in edge://extensions.'
