@echo off
setlocal
cd /d "%~dp0"
set "SERVER=%~dp0FS62-Web-Demo\server.py"
set "BLENDER_EXE=C:\Program Files\Blender Foundation\Blender 5.2\blender.exe"
if not exist "%BLENDER_EXE%" set "BLENDER_EXE="
if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe" (
  "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe" -B "%SERVER%" --background --open
  if not errorlevel 1 exit /b 0
)
where py >nul 2>nul
if not errorlevel 1 (
  py -3 -B "%SERVER%" --background --open
  if not errorlevel 1 exit /b 0
)
where python >nul 2>nul
if not errorlevel 1 (
  python -B "%SERVER%" --background --open
  if not errorlevel 1 exit /b 0
)
echo FS62 Studio could not start. Check Python 3.9+ and the startup log at "%TEMP%\fs62-studio-server.log".
pause

