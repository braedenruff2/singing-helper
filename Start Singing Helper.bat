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
echo Singing Helper: http://127.0.0.1:%PORT%/   (use 127.0.0.1, not localhost, for Spotify)
rem update.py runs the newest version from GitHub (a copy kept in its own folder; this folder isn't changed; offline:
rem the last copy) with its tools\server.py, which also turns on "Make notes from audio" when its packages are installed.
rem It opens the page in the browser once it's ready. "Start Singing Helper.bat local" runs this folder as it is.
%PY% tools\update.py serve %PORT% %1
pause
