@echo off
setlocal
set "ENGINE_DIR=%~dp0"
set "HF_HUB_OFFLINE=1"
set "PYTHONPATH=%ENGINE_DIR%"
"%ENGINE_DIR%.venv\Scripts\python.exe" -u -m murmur_engine.router %*
