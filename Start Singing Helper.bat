@echo off
rem Starts Singing Helper on http://127.0.0.1:8000/ and opens it in your browser. Close this window to stop it.
cd /d "%~dp0"
set PORT=8000
set PY=
where py >nul 2>nul && set PY=py -3
if not defined PY where python >nul 2>nul && set PY=python
if not defined PY (
  echo Python was not found. Install it from https://www.python.org/downloads/ ^(tick "Add python.exe to PATH"^), then run this again.
  pause
  exit /b 1
)
rem the newest version from GitHub (a copy kept in its own folder; this folder isn't changed). Offline: the last copy.
rem "Start Singing Helper.bat local" runs this folder as it is.
set "APP=%~dp0."
for /f "usebackq delims=" %%d in (`%PY% tools\update.py %1`) do set "APP=%%d"
rem open the page once the server has had a moment to start
start "" /min cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:%PORT%/"
echo Singing Helper: http://127.0.0.1:%PORT%/   (use 127.0.0.1, not localhost, for Spotify)
rem server.py also turns on "Make notes from audio" when its Python packages are installed
%PY% "%APP%\tools\server.py" --port %PORT%
pause
