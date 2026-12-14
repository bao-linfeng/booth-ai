@echo off
setlocal
cd /d "%~dp0"
if not exist "%~dp0..\..\.local" mkdir "%~dp0..\..\.local"
if not exist "%~dp0..\..\.local\fs62-bridge-token" (
  powershell -NoProfile -Command "$token = [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(48)).TrimEnd('=').Replace('+','-').Replace('/','_'); [IO.File]::WriteAllText('%~dp0..\..\.local\fs62-bridge-token', $token, [Text.Encoding]::ASCII)"
)
set "FS62_BRIDGE_TOKEN_FILE=%~dp0..\..\.local\fs62-bridge-token"
set "BLENDER_EXE=D:\Programs\blender\blender.exe"
if not exist "%BLENDER_EXE%" set "BLENDER_EXE=blender"
where node >nul 2>nul
if errorlevel 1 (
  echo FS62 Blender bridge could not start. Install Node.js 24 or later.
  exit /b 1
)
node "%~dp0fs62-render-bridge.mjs"
exit /b %errorlevel%
