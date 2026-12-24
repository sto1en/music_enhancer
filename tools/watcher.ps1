param(
  [switch]$Once
)

$ErrorActionPreference = "Stop"
$cfgPath = Join-Path $PSScriptRoot "dev.config.json"
$cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
$repo = $cfg.repoDir
$logFile = $cfg.logFile
$stateFile = $cfg.stateFile
$cmdFile = Join-Path $PSScriptRoot "command.txt"
$devBuild = $cfg.devBuildDir
$stableBuild = $cfg.stableBuildDir
$branch = $cfg.branch
$stableBranch = $cfg.stableBranch
$poll = [int]$cfg.pollSeconds
$cdpPort = [int]$cfg.cdpPort

function Write-Log([string]$msg) {
  $line = "[{0}] {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $msg
  $dir = Split-Path $logFile -Parent
  if (!(Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  Add-Content -Path $logFile -Value $line -Encoding UTF8
  Write-Host $line
}

function Read-State {
  if (Test-Path $stateFile) {
    try { return Get-Content $stateFile -Raw | ConvertFrom-Json } catch {}
  }
  return [pscustomobject]@{
    version = "unknown"; lastCommit = ""; lastCommitTime = ""; status = "init";
    lastCheck = ""; lastUpdate = ""; lastTest = "not run"; lastError = "";
    paused = $false; buildMode = "dev"; extensionReload = "unknown"
  }
}

function Save-State($state) {
  $state | ConvertTo-Json -Depth 6 | Set-Content -Path $stateFile -Encoding UTF8
}

function Get-RepoVersion {
  $m = Join-Path $repo "manifest.json"
  if (Test-Path $m) { try { return (Get-Content $m -Raw | ConvertFrom-Json).version } catch {} }
  return "unknown"
}

function Get-HeadCommit {
  Push-Location $repo
  try { return (git rev-parse --short HEAD 2>$null).Trim() } catch { return "" } finally { Pop-Location }
}

function Get-HeadCommitFull {
  Push-Location $repo
  try { return (git rev-parse HEAD 2>$null).Trim() } catch { return "" } finally { Pop-Location }
}

function Get-HeadCommitTime {
  Push-Location $repo
  try { return (git log -1 --format="%ci" 2>$null).Trim() } catch { return "" } finally { Pop-Location }
}

function Has-LocalChanges {
  Push-Location $repo
  try {
    $s = git status --porcelain 2>$null
    return [bool]($s | Where-Object { $_.Trim().Length -gt 0 })
  } finally { Pop-Location }
}

function Ensure-DevBranch {
  Push-Location $repo
  try {
    $cur = (git branch --show-current 2>$null).Trim()
    if ($cur -ne $branch) {
      $exists = git branch --list $branch 2>$null
      if (-not $exists) { git checkout -b $branch 2>&1 | Out-Null; Write-Log "Created branch $branch" }
      else { git checkout $branch 2>&1 | Out-Null; Write-Log "Switched to $branch" }
    }
  } finally { Pop-Location }
}

function Invoke-NpmCheck {
  Push-Location $repo
  try {
    $out = cmd /c "npm run check 2>&1"
    $code = $LASTEXITCODE
    return @{ ok = ($code -eq 0); code = $code; output = ($out | Out-String).Trim() }
  } finally { Pop-Location }
}

function Copy-Build([string]$target) {
  if (Test-Path $target) { Remove-Item -Path $target -Recurse -Force }
  New-Item -ItemType Directory -Path $target -Force | Out-Null
  $exclude = @('.git','.github','.dev-build','.dev-build.bak','.dev-build.pre-stable','.stable-build','.edge-dev-profile','tools','node_modules','.gitignore')
  Get-ChildItem -Path $repo -Force | Where-Object { $exclude -notcontains $_.Name } | ForEach-Object {
    Copy-Item -Path $_.FullName -Destination (Join-Path $target $_.Name) -Recurse -Force
  }
  # dev-only marker
  $builtAt = Get-Date -Format "o"
  '{"dev":true,"commit":"' + (Get-HeadCommit) + '","builtAt":"' + $builtAt + '"}' | Set-Content -Path (Join-Path $target ".dev-build.json") -Encoding UTF8
  $updaterUi = Join-Path $target "updater-ui.js"
  if (Test-Path $updaterUi) {
    $script = [IO.File]::ReadAllText($updaterUi, [Text.Encoding]::UTF8)
    [IO.File]::WriteAllText($updaterUi, $script.Replace("__ME_BUILD_AT__", $builtAt), (New-Object Text.UTF8Encoding($false)))
  }
  $manifestPath = Join-Path $target "manifest.json"
  $manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
  if ($manifest.permissions -notcontains "alarms") { $manifest.permissions += "alarms" }
  $manifest | ConvertTo-Json -Depth 20 | Set-Content $manifestPath -Encoding UTF8
  # patch service worker in build only (dev reload hook)
  $sw = Join-Path $target "service-worker.js"
  if (Test-Path $sw) {
    $content = Get-Content $sw -Raw
    $hook = @"

// --- DEV-ONLY RELOAD HOOK (not in stable source) ---
try {
  self.__ME_DEV__ = true;
  const devMarker = async () => {
    const response = await fetch(chrome.runtime.getURL(".dev-build.json"), {cache:"no-store"});
    if (!response.ok) throw new Error("Dev marker unavailable");
    return (await response.json()).builtAt;
  };
  let loadedBuild = null;
  const initDevBuild = (async () => {
    const saved = await chrome.storage.local.get("meDevLoadedBuild");
    loadedBuild = saved.meDevLoadedBuild || await devMarker();
    await chrome.storage.local.set({meDevLoadedBuild:loadedBuild});
  })().catch(()=>{});
  chrome.alarms.onAlarm.addListener(async alarm => {
    if (alarm.name !== "me-dev-update") return;
    try {
      await initDevBuild;
      const next = await devMarker();
      if (loadedBuild && next && next !== loadedBuild) {
        await chrome.storage.local.set({meDevLoadedBuild:next});
        chrome.runtime.reload();
      }
    } catch (_) {}
  });
  chrome.alarms.create("me-dev-update", {periodInMinutes:0.5});
  self.__meReinjectMusicTabs = async function __meReinjectMusicTabs() {
    try {
      const tabs = await chrome.tabs.query({url:["https://music.yandex.ru/*","https://music.yandex.by/*","https://music.yandex.kz/*","https://music.yandex.com/*","https://music.yandex.uz/*","https://music.yandex.tm/*","https://music.yandex.tj/*","https://music.yandex.kg/*","https://music.yandex.az/*","https://music.yandex.ge/*","https://music.yandex.am/*","https://music.yandex.md/*","https://music.yandex.ee/*","https://music.yandex.lt/*","https://music.yandex.lv/*","https://music.yandex.pl/*","https://music.yandex.fr/*","https://music.yandex.co.il/*","https://music.yandex.com.tr/*","https://music.yandex.uz/*","https://vk.com/*","https://vk.ru/*","https://www.youtube.com/*","https://music.youtube.com/*","https://open.spotify.com/*","https://soundcloud.com/*","https://*.bandcamp.com/*","https://music.apple.com/*","https://www.deezer.com/*"]});
      for (const t of tabs) {
        try { await chrome.scripting.executeScript({target:{tabId:t.id,allFrames:true},files:["settings.js","bridge.js"]}); } catch(_e) {}
      }
      return {ok:true,count:tabs.length};
    } catch(e) { return {ok:false,error:String(e&&e.message||e)}; }
  }
  chrome.runtime.onInstalled.addListener((d)=>{ if(d && d.reason !== "chrome_update") { void __meReinjectMusicTabs(); } });
  chrome.runtime.onStartup.addListener(()=>{ void __meReinjectMusicTabs(); });
  // Reinjection on SW wake (covers reload case)
  void __meReinjectMusicTabs();
  chrome.runtime.onMessage.addListener((msg,_sender,respond)=>{
    if (msg && msg.target === "YM_DEV" && msg.type === "DEV_PING") { respond({ok:true,dev:true,version: (self.YMSettings && YMSettings.VERSION) || "unknown"}); return false; }
    if (msg && msg.target === "YM_DEV" && msg.type === "DEV_REINJECT") { __meReinjectMusicTabs().then(respond); return true; }
    return false;
  });
} catch(_devErr) { /* never break stable logic */ }
// --- END DEV-ONLY RELOAD HOOK ---
"@
    if ($content -notmatch '__ME_DEV__') {
      Add-Content -Path $sw -Value $hook -Encoding UTF8
    }
  }
}

function Get-ExtensionId {
  # read from state if known
  $st = Read-State
  if ($st.extensionId) { return $st.extensionId }
  return $null
}

function Invoke-ReloadExtension([string]$extId) {
  $reloadScript = Join-Path $PSScriptRoot "reload_extension.mjs"
  if (!(Test-Path $reloadScript)) { return @{ ok=$false; error="reload_extension.mjs not found" } }
  $args = @($reloadScript, "--port=$cdpPort")
  if ($extId) { $args += "--extension-id=$extId" }
  $args += "--dev-build-dir=$devBuild"
  $out = cmd /c "node `"$reloadScript`" --port=$cdpPort $(if($extId){"--extension-id=$extId"}else{''}) --dev-build-dir=`"$devBuild`" 2>&1"
  $code = $LASTEXITCODE
  $text = ($out | Out-String).Trim()
  # try parse json
  try {
    $j = $text | ConvertFrom-Json
    return $j
  } catch {
    return @{ ok=($code -eq 0); raw=$text; code=$code }
  }
}

function Ensure-StableSnapshot {
  if (Test-Path (Join-Path $stableBuild "manifest.json")) { return $true }
  Write-Log "Creating stable snapshot from $stableBranch..."
  Push-Location $repo
  try {
    $cur = (git branch --show-current 2>$null).Trim()
    $dirty = Has-LocalChanges
    if ($dirty) { Write-Log "Cannot create stable snapshot: local changes present."; return $false }
    git show-ref --verify --quiet refs/heads/$stableBranch
    if ($LASTEXITCODE -ne 0) { Write-Log "No local $stableBranch branch."; return $false }
    git checkout $stableBranch 2>&1 | Out-Null
    Copy-Build $stableBuild
    # remove dev hook from stable build
    $sw = Join-Path $stableBuild "service-worker.js"
    if (Test-Path $sw) {
      $c = Get-Content $sw -Raw
      $marker = "// --- DEV-ONLY RELOAD HOOK"
      $idx = $c.IndexOf($marker)
      if ($idx -ge 0) { $c.Substring(0,$idx) | Set-Content -Path $sw -Encoding UTF8 }
    }
    $marker = Join-Path $stableBuild ".dev-build.json"
    if (Test-Path $marker) { Remove-Item $marker -Force }
    git checkout $cur 2>&1 | Out-Null
    Write-Log "Stable snapshot created at $stableBuild"
    return $true
  } finally { Pop-Location }
}

function Get-RemoteHead {
  Push-Location $repo
  try {
    $prev = $ErrorActionPreference; $ErrorActionPreference = "Continue"
    git fetch origin $branch 2>$null | Out-Null
    $fetchCode = $LASTEXITCODE
    $ErrorActionPreference = $prev
    if ($fetchCode -ne 0) { return "" }
    $remote = (git rev-parse "origin/$branch" 2>$null).Trim()
    if ($LASTEXITCODE -ne 0) { return "" }
    return $remote
  } catch { return "" } finally { $ErrorActionPreference = "Stop"; Pop-Location }
}

function Do-Update([string]$reason) {
  $state = Read-State
  $state.status = "updating: $reason"
  $state.lastCheck = (Get-Date -Format "o")
  Save-State $state

  Write-Log "Update triggered: $reason"
  if (Has-LocalChanges) {
    $msg = "Local uncommitted changes detected. Update skipped to avoid overwriting."
    Write-Log $msg
    $state.status = "blocked: local changes"
    $state.lastError = $msg
    Save-State $state
    return $false
  }

  Ensure-DevBranch

  Push-Location $repo
  try {
    $before = (git rev-parse HEAD 2>$null).Trim()
    $prev = $ErrorActionPreference; $ErrorActionPreference = "Continue"
    git fetch origin $branch 2>$null | Out-Null
    $fetchCode = $LASTEXITCODE
    $ErrorActionPreference = $prev
    if ($fetchCode -ne 0) {
      $state.status = "fetch failed"
      $state.lastError = "Git fetch failed; keeping previous build."
      Save-State $state
      Write-Log $state.lastError
      return $false
    }
    $remoteRef = "origin/$branch"
    $prev2 = $ErrorActionPreference; $ErrorActionPreference = "Continue"
    $remoteExists = git rev-parse --verify $remoteRef 2>$null
    $verifyCode = $LASTEXITCODE
    $ErrorActionPreference = $prev2
    if ($verifyCode -ne 0) {
      $state.status = "fetch failed"
      $state.lastError = "Remote branch $remoteRef not found; keeping previous build."
      Save-State $state
      Write-Log $state.lastError
      return $false
    } else {
      $local = (git rev-parse HEAD 2>$null).Trim()
      $remote = (git rev-parse $remoteRef 2>$null).Trim()
      if ($local -ne $remote) {
        $beforeMerge = $local
        # fast-forward only
        $prev3 = $ErrorActionPreference; $ErrorActionPreference = "Continue"
        git merge --ff-only $remoteRef 2>$null | Out-Null
        $mergeCode = $LASTEXITCODE
        $ErrorActionPreference = $prev3
        if ($mergeCode -ne 0) {
          $msg = "Cannot fast-forward $branch to $remoteRef (diverged?). Update skipped."
          Write-Log $msg
          $state.status = "blocked: diverged"
          $state.lastError = $msg
          Save-State $state
          return $false
        }
        $afterMerge = (git rev-parse HEAD 2>$null).Trim()
        if ($afterMerge -ne $beforeMerge) { Write-Log "Pulled ${branch}: $beforeMerge -> $afterMerge" }
        else { Write-Log "Local $branch already contains $remoteRef." }
      } else {
        Write-Log "No new commits on $remoteRef."
      }
    }
  } finally { $ErrorActionPreference = "Stop"; Pop-Location }

  # run checks
  $state.status = "testing"
  Save-State $state
  $check = Invoke-NpmCheck
  $state.lastTest = if ($check.ok) { "PASS @ $(Get-Date -Format 'HH:mm:ss')" } else { "FAIL @ $(Get-Date -Format 'HH:mm:ss')" }
  if (-not $check.ok) {
    $msg = "npm run check FAILED (exit $($check.code)). Keeping previous build."
    Write-Log $msg
    Write-Log ($check.output | Select-Object -Last 20)
    $state.status = "test failed"
    $state.lastError = $msg
    Save-State $state
    return $false
  }
  Write-Log "npm run check PASSED"

  # backup current build
  $backup = "$devBuild.bak"
  if (Test-Path $devBuild) {
    if (Test-Path $backup) { Remove-Item $backup -Recurse -Force }
    Copy-Item $devBuild $backup -Recurse -Force
  }

  try {
    Copy-Build $devBuild
    Write-Log "Dev build updated at $devBuild"
  } catch {
    $msg = "Build copy failed: $($_.Exception.Message). Restoring backup."
    Write-Log $msg
    if (Test-Path $backup) {
      if (Test-Path $devBuild) { Remove-Item $devBuild -Recurse -Force }
      Copy-Item $backup $devBuild -Recurse -Force
    }
    $state.status = "build failed"
    $state.lastError = $msg
    Save-State $state
    return $false
  }

  # reload extension via CDP
  $state.status = "reloading extension"
  Save-State $state
  $reload = Invoke-ReloadExtension $state.extensionId
  if ($reload.ok) {
    Write-Log "Extension reload OK: $($reload | ConvertTo-Json -Compress)"
    $state.extensionReload = "ok @ $(Get-Date -Format 'HH:mm:ss')"
    if ($reload.extensionId) { $state | Add-Member -NotePropertyName extensionId -NotePropertyValue $reload.extensionId -Force }
    $state.lastError = ""
  } else {
    $msg = "Extension reload failed: $($reload | ConvertTo-Json -Compress). Build updated on disk; reload Edge extension manually."
    Write-Log $msg
    $state.extensionReload = "failed @ $(Get-Date -Format 'HH:mm:ss')"
    $state.lastError = $msg
  }

  $state.version = Get-RepoVersion
  $state.lastCommit = Get-HeadCommit
  $state.lastCommitTime = Get-HeadCommitTime
  $state.lastUpdate = (Get-Date -Format "o")
  $state.status = if ($reload.ok) { "up to date" } else { "updated on disk (reload pending)" }
  $state.buildMode = "dev"
  Save-State $state
  return $true
}

function Do-Stable {
  $state = Read-State
  Write-Log "Switching to stable build..."
  $ok = Ensure-StableSnapshot
  if (-not $ok) {
    $state.status = "stable switch failed"
    $state.lastError = "Could not create stable snapshot (local changes or missing main)."
    Save-State $state
    return
  }
  # point dev-build to stable content? No - better copy stable into dev-build location for Edge.
  $backup = "$devBuild.pre-stable"
  if (Test-Path $devBuild) {
    if (Test-Path $backup) { Remove-Item $backup -Recurse -Force }
    Copy-Item $devBuild $backup -Recurse -Force
  }
  if (Test-Path $devBuild) { Remove-Item $devBuild -Recurse -Force }
  Copy-Item $stableBuild $devBuild -Recurse -Force
  $reload = Invoke-ReloadExtension $state.extensionId
  $state.buildMode = "stable"
  $state.version = Get-RepoVersion  # note: repo may be on dev; read from build
  $bm = Join-Path $devBuild "manifest.json"
  if (Test-Path $bm) { try { $state.version = (Get-Content $bm -Raw | ConvertFrom-Json).version } catch {} }
  $state.status = if ($reload.ok) { "stable build active" } else { "stable on disk (reload pending)" }
  $state.extensionReload = if ($reload.ok) { "ok @ $(Get-Date -Format 'HH:mm:ss')" } else { "failed @ $(Get-Date -Format 'HH:mm:ss')" }
  $state.lastUpdate = (Get-Date -Format "o")
  if ($reload.extensionId) { $state | Add-Member -NotePropertyName extensionId -NotePropertyValue $reload.extensionId -Force }
  Save-State $state
  Write-Log "Stable build activated."
}

# --- main ---
Write-Log "Watcher started. Repo=$repo branch=$branch poll=${poll}s"
Ensure-DevBranch
$null = Ensure-StableSnapshot

# initial build if missing
if (!(Test-Path (Join-Path $devBuild "manifest.json"))) {
  Write-Log "No dev build found. Creating initial dev build..."
  $check = Invoke-NpmCheck
  $state = Read-State
  $state.lastTest = if ($check.ok) { "PASS @ $(Get-Date -Format 'HH:mm:ss')" } else { "FAIL @ $(Get-Date -Format 'HH:mm:ss')" }
  if ($check.ok) {
    Copy-Build $devBuild
    $state.status = "initial build ready"
    $state.lastError = ""
    Write-Log "Initial dev build created."
  } else {
    $state.status = "initial check failed"
    $state.lastError = "npm run check failed on initial build"
    Write-Log "Initial check failed; build not created."
  }
  $state.version = Get-RepoVersion
  $state.lastCommit = Get-HeadCommit
  $state.lastCommitTime = Get-HeadCommitTime
  Save-State $state
} else {
  $state = Read-State
  $state.version = Get-RepoVersion
  if (-not $state.status) { $state.status = "watching" }
  Save-State $state
}

if ($Once) {
  Do-Update "manual-once"
  exit 0
}

while ($true) {
  try {
    # read command
    if (Test-Path $cmdFile) {
      $cmd = (Get-Content $cmdFile -Raw).Trim().ToLowerInvariant()
      Remove-Item $cmdFile -Force -ErrorAction SilentlyContinue
      $state = Read-State
      switch ($cmd) {
        "update" { $state.paused = $false; Save-State $state; Do-Update "manual" }
        "pause"  { $state.paused = $true; $state.status = "paused"; Save-State $state; Write-Log "Paused." }
        "resume" { $state.paused = $false; $state.status = "watching"; Save-State $state; Write-Log "Resumed." }
        "stable" { Do-Stable }
        "dev"    { $state.paused = $false; Save-State $state; Do-Update "switch-to-dev" }
        "quit"   { Write-Log "Quit command received."; $state.status = "stopped"; Save-State $state; exit 0 }
        default  { Write-Log "Unknown command: $cmd" }
      }
    }

    $state = Read-State
    $state.lastCheck = (Get-Date -Format "o")
    if (-not $state.paused -and $state.buildMode -ne "stable") {
      # check remote
      $remote = Get-RemoteHead
      $local = Get-HeadCommitFull
      $installed = ""
      try { $installed = (Get-Content (Join-Path $devBuild ".dev-build.json") -Raw | ConvertFrom-Json).commit } catch {}
      $remoteAhead = $false
      if ($remote -and $local -and $remote -ne $local) {
        Push-Location $repo
        try {
          git merge-base --is-ancestor $remote $local 2>$null
          $remoteAhead = ($LASTEXITCODE -ne 0)
        } finally { Pop-Location }
      }
      if ($remote -and $local -and ($remoteAhead -or $installed -ne (Get-HeadCommit))) {
        Write-Log "New remote commit detected: $local -> $remote"
        Do-Update "remote change"
      } else {
        $state = Read-State
        if (-not $remote) { $state.status = "fetch failed"; $state.lastError = "Cannot reach origin/$branch." }
        elseif ($state.status -notmatch "blocked|failed|stable|pending") { $state.status = "watching (no changes)" }
        $state.version = Get-RepoVersion
        $state.lastCommit = Get-HeadCommit
        $state.lastCommitTime = Get-HeadCommitTime
        Save-State $state
      }
    } else {
      $state.status = if ($state.buildMode -eq "stable") { "stable build active" } else { "paused" }
      Save-State $state
    }
  } catch {
    $msg = "Watcher error: $($_.Exception.Message)"
    Write-Log $msg
    $state = Read-State
    $state.lastError = $msg
    $state.status = "error"
    Save-State $state
  }
  Start-Sleep -Seconds $poll
}


