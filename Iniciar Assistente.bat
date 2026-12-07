@echo off
chcp 65001 >nul
cd /d "%~dp0"

REM Encerra qualquer instancia antiga do Electron e dos servidores nas portas 3456/3457
powershell -NoProfile -Command "$ProgressPreference='SilentlyContinue'; foreach ($p in 3456,3457) { $conns = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue; foreach ($c in $conns) { Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue } }; Get-Process -Name electron, Tattoo -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 600"

if exist "%~dp0node_modules\electron\dist\electron.exe" (
  start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
) else (
  echo Electron nao encontrado. Rode "npm install" nesta pasta.
  pause
)
