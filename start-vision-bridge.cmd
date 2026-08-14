@echo off
rem Start the Vision Bridge strip proxy (http://127.0.0.1:8787/v1).
cd /d "%~dp0"
if exist vision-bridge.env (
  for /f "usebackq delims=" %%L in ("vision-bridge.env") do set "%%L"
)
node vision-bridge.mjs
