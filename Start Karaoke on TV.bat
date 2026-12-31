@echo off
rem Karaoke on the TV with a laptop: plug the laptop into the TV (HDMI) and the mic into the laptop, then double-click this.
rem This one file is all a laptop needs (Windows 10 or 11): it gets the newest Singing Helper from GitHub each time (offline: the
rem last copy), starts it on http://127.0.0.1:8000/ and opens the karaoke screen. Close this window to stop it.
title Singing Helper karaoke
setlocal
if not defined PORT set PORT=8000
set "PY="
rem (each is run, not only looked for: Windows has a fake "python" that only opens its store)
for %%P in ("py -3" "python" "python3") do if not defined PY %%~P -c "import sys; sys.exit(sys.version_info < (3, 8))" >nul 2>nul && set "PY=%%~P"
if defined PY goto :start
echo This laptop needs Python first (free, once).
where winget >nul 2>nul
if errorlevel 1 goto :byhand
choice /c YN /m "Install it now"
if errorlevel 2 goto :byhand
winget install -e --id Python.Python.3.13 --scope user --accept-package-agreements --accept-source-agreements
echo.
echo When it says it is installed, close this window and double-click "Start Karaoke on TV" again.
pause
exit /b 1
:byhand
echo Get it from https://www.python.org/downloads/ (tick "Add python.exe to PATH"), then double-click this again.
pause
exit /b 1

:start
set "BASE=%LOCALAPPDATA%\SingingHelper\start\tools"
if not exist "%BASE%" mkdir "%BASE%"
if not defined SH_UPDATE_URL set "SH_UPDATE_URL=https://raw.githubusercontent.com/braedenruff2/singing-helper/main/tools/update.py"
curl -fsSL -m 20 -o "%BASE%\update.new" "%SH_UPDATE_URL%" 2>nul && move /y "%BASE%\update.new" "%BASE%\update.py" >nul
if exist "%BASE%\update.py" goto :run
echo The first start needs the internet, to get Singing Helper. Connect the laptop and double-click this again.
if not defined SH_NO_BROWSER pause
exit /b 1
:run
%PY% "%BASE%\update.py" serve %PORT% karaoke
if not defined SH_NO_BROWSER pause
