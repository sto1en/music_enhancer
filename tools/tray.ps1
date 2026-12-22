# Music Enhancer Dev Tray
# Requires: Windows PowerShell 5+ / PowerShell 7, .NET WinForms
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$ErrorActionPreference = "SilentlyContinue"
$root = "D:\projects\music_enhancer"
$tools = Join-Path $root "tools"
$cfgPath = Join-Path $tools "dev.config.json"
$stateFile = Join-Path $tools "state.json"
$cmdFile = Join-Path $tools "command.txt"
$logFile = Join-Path $tools "logs\sync.log"
$watcher = Join-Path $tools "watcher.ps1"

function Read-StateSafe {
  try {
    if (Test-Path $stateFile) { return Get-Content $stateFile -Raw | ConvertFrom-Json }
  } catch {}
  return [pscustomobject]@{ status="unknown"; version="?"; lastCommit="?"; lastTest="?"; paused=$false; buildMode="dev"; lastError="" }
}

function Send-Command([string]$cmd) {
  Set-Content -Path $cmdFile -Value $cmd -Encoding UTF8
}

function Ensure-Watcher {
  $existing = Get-CimInstance Win32_Process -Filter "Name='powershell.exe' OR Name='pwsh.exe'" | Where-Object { $_.CommandLine -match 'watcher\.ps1' }
  if (-not $existing) {
    Start-Process -FilePath "powershell.exe" -ArgumentList "-ExecutionPolicy","Bypass","-WindowStyle","Hidden","-File",$watcher -WorkingDirectory $root -WindowStyle Hidden
  }
}

Ensure-Watcher

$notify = New-Object System.Windows.Forms.NotifyIcon
$notify.Icon = [System.Drawing.SystemIcons]::Application
$notify.Visible = $true
$notify.Text = "Music Enhancer Dev"

$menu = New-Object System.Windows.Forms.ContextMenuStrip

$itemStatus = New-Object System.Windows.Forms.ToolStripMenuItem("Status: ...")
$itemStatus.Enabled = $false
$itemVersion = New-Object System.Windows.Forms.ToolStripMenuItem("Version: ...")
$itemVersion.Enabled = $false
$itemCommit = New-Object System.Windows.Forms.ToolStripMenuItem("Commit: ...")
$itemCommit.Enabled = $false
$itemTest = New-Object System.Windows.Forms.ToolStripMenuItem("Tests: ...")
$itemTest.Enabled = $false
$itemError = New-Object System.Windows.Forms.ToolStripMenuItem("Last error: -")
$itemError.Enabled = $false

$menu.Items.Add($itemStatus) | Out-Null
$menu.Items.Add($itemVersion) | Out-Null
$menu.Items.Add($itemCommit) | Out-Null
$menu.Items.Add($itemTest) | Out-Null
$menu.Items.Add($itemError) | Out-Null
$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator)) | Out-Null

$btnUpdate = New-Object System.Windows.Forms.ToolStripMenuItem("Обновить сейчас")
$btnUpdate.Add_Click({ Send-Command "update"; $notify.BalloonTipTitle="Music Enhancer Dev"; $notify.BalloonTipText="Команда обновления отправлена."; $notify.ShowBalloonTip(2000) })
$menu.Items.Add($btnUpdate) | Out-Null

$btnPause = New-Object System.Windows.Forms.ToolStripMenuItem("Приостановить автообновление")
$btnPause.Add_Click({
  $s = Read-StateSafe
  if ($s.paused) { Send-Command "resume" } else { Send-Command "pause" }
})
$menu.Items.Add($btnPause) | Out-Null

$btnStable = New-Object System.Windows.Forms.ToolStripMenuItem("Вернуться к стабильной версии")
$btnStable.Add_Click({ Send-Command "stable"; $notify.BalloonTipTitle="Music Enhancer Dev"; $notify.BalloonTipText="Переключение на стабильную сборку..."; $notify.ShowBalloonTip(2000) })
$menu.Items.Add($btnStable) | Out-Null

$btnDev = New-Object System.Windows.Forms.ToolStripMenuItem("Вернуться к dev-ветке")
$btnDev.Add_Click({ Send-Command "dev"; $notify.BalloonTipTitle="Music Enhancer Dev"; $notify.BalloonTipText="Переключение на dev..."; $notify.ShowBalloonTip(2000) })
$menu.Items.Add($btnDev) | Out-Null

$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator)) | Out-Null

$btnLog = New-Object System.Windows.Forms.ToolStripMenuItem("Открыть журнал")
$btnLog.Add_Click({ if (Test-Path $logFile) { Start-Process notepad.exe $logFile } else { [System.Windows.Forms.MessageBox]::Show("Журнал пока не создан.","Music Enhancer Dev") } })
$menu.Items.Add($btnLog) | Out-Null

$btnFolder = New-Object System.Windows.Forms.ToolStripMenuItem("Открыть папку проекта")
$btnFolder.Add_Click({ Start-Process explorer.exe $root })
$menu.Items.Add($btnFolder) | Out-Null

$btnEdge = New-Object System.Windows.Forms.ToolStripMenuItem("Запустить Edge (dev-профиль)")
$btnEdge.Add_Click({ Start-Process -FilePath (Join-Path $tools "Start-MusicEnhancerDev.cmd") -WorkingDirectory $tools })
$menu.Items.Add($btnEdge) | Out-Null

$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator)) | Out-Null

$btnExit = New-Object System.Windows.Forms.ToolStripMenuItem("Выход")
$btnExit.Add_Click({
  Send-Command "quit"
  $notify.Visible = $false
  $notify.Dispose()
  $timer.Stop()
  $appContext.ExitThread()
})
$menu.Items.Add($btnExit) | Out-Null

$notify.ContextMenuStrip = $menu

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 3000
$timer.Add_Tick({
  $s = Read-StateSafe
  $status = if ($s.status) { $s.status } else { "unknown" }
  $ver = if ($s.version) { $s.version } else { "?" }
  $commit = if ($s.lastCommit) { $s.lastCommit } else { "?" }
  $test = if ($s.lastTest) { $s.lastTest } else { "?" }
  $mode = if ($s.buildMode) { $s.buildMode } else { "dev" }
  $paused = [bool]$s.paused

  $itemStatus.Text = "Статус: $status [$mode]"
  $itemVersion.Text = "Версия: $ver"
  $itemCommit.Text = "Коммит: $commit"
  $itemTest.Text = "Тесты: $test"
  $err = if ($s.lastError) { [string]$s.lastError } else { "-" }
  if ($err.Length -gt 70) { $err = $err.Substring(0,67) + "..." }
  $itemError.Text = "Ошибка: $err"
  $btnPause.Text = if ($paused) { "Возобновить автообновление" } else { "Приостановить автообновление" }

  $tip = "ME Dev v$ver`n$status"
  if ($tip.Length -gt 63) { $tip = $tip.Substring(0,63) }
  $notify.Text = $tip
})
$timer.Start()

# initial refresh
$timer.Add_Tick({}) | Out-Null
$notify.BalloonTipTitle = "Music Enhancer Dev"
$notify.BalloonTipText = "Трей запущен. Автосинхронизация активна."
$notify.ShowBalloonTip(2000)

# Force first update
$s0 = Read-StateSafe
$itemStatus.Text = "Статус: $($s0.status)"

$appContext = New-Object System.Windows.Forms.ApplicationContext
[System.Windows.Forms.Application]::Run($appContext)
