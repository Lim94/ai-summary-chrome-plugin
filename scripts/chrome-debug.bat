@echo off
setlocal

set "CHROME_EXE=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME_EXE%" set "CHROME_EXE=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"

if not exist "%CHROME_EXE%" (
  echo [ERROR] Chrome executable not found.
  echo Please install Chrome or update path in scripts\chrome-debug.bat
  exit /b 1
)

set "DEBUG_PROFILE=%USERPROFILE%\ChromeDebugProfile"
if not exist "%DEBUG_PROFILE%" mkdir "%DEBUG_PROFILE%"

echo Starting Chrome in remote-debug mode on 9222...
start "" "%CHROME_EXE%" --remote-debugging-port=9222 --user-data-dir="%DEBUG_PROFILE%"

echo Done. Visit http://127.0.0.1:9222/json to verify.
exit /b 0
