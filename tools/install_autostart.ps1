$ErrorActionPreference = "Stop"
$root = "D:\projects\music_enhancer"
$cmd = Join-Path $root "tools\Start-MusicEnhancerDev.cmd"
$name = "MusicEnhancerDev"
# Use a small VBS-less direct cmd start via reg Run
$val = "cmd.exe /c start """" /min `"$cmd`""
New-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run" -Name $name -Value $val -PropertyType String -Force | Out-Null
Write-Output "Autostart installed: HKCU\...\Run\$name"
Write-Output "Value: $val"
