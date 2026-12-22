@echo off
setlocal
set "ROOT=D:\projects\music_enhancer"
set "EDGE=C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
set "PROFILE=%ROOT%\.edge-dev-profile"
set "BUILD=%ROOT%\.dev-build"
set "PORT=9223"

if not exist "%BUILD%\manifest.json" (
  echo [Music Enhancer Dev] Dev build not found. Running initial sync...
  powershell -ExecutionPolicy Bypass -File "%ROOT%\tools\watcher.ps1" -Once
)

if not exist "%BUILD%\manifest.json" (
  echo [Music Enhancer Dev] ERROR: Dev build could not be created. Check tools\logs\sync.log
  pause
  exit /b 1
)

if not exist "%PROFILE%" mkdir "%PROFILE%"

echo [Music Enhancer Dev] Starting Edge with dev extension...
echo   Profile: %PROFILE%
echo   Extension: %BUILD%
echo   CDP port: %PORT%
start "" "%EDGE%" --user-data-dir="%PROFILE%" --remote-debugging-port=%PORT% --load-extension="%BUILD%" --no-first-run --no-default-browser-check --disable-features=Translate,msEdgeCollections,msEdgeShoppingUI https://music.yandex.ru/

echo [Music Enhancer Dev] Starting watcher...
powershell -ExecutionPolicy Bypass -WindowStyle Minimized -File "%ROOT%\tools\tray.ps1"
endlocal
