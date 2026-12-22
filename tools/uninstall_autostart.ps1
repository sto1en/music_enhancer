$ErrorActionPreference = "Stop"
$name = "MusicEnhancerDev"
Remove-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run" -Name $name -ErrorAction SilentlyContinue
Write-Output "Autostart removed: $name"
