$ErrorActionPreference = "Stop"
$root = "D:\projects\music_enhancer"
$tray = Join-Path $root "tools\tray.ps1"
$name = "MusicEnhancerDev"
$val = "powershell.exe -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$tray`""
New-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run" -Name $name -Value $val -PropertyType String -Force | Out-Null
Write-Output "Autostart installed: HKCU\...\Run\$name"
Write-Output "Value: $val"