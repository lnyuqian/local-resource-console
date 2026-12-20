@echo off
chcp 65001 >nul
title 本机资源管理器 Dev
cd /d "%~dp0"

REM 清掉 ELECTRON_RUN_AS_NODE，避免 Electron 以纯 Node 模式启动
set ELECTRON_RUN_AS_NODE=

if not exist node_modules (
    echo [本机资源管理器] First run: installing dependencies...
    call npm install --no-audit --no-fund
    if errorlevel 1 (
        echo [本机资源管理器] Dependency install FAILED.
        pause
        exit /b 1
    )
)

echo [本机资源管理器] Starting dev mode (Vite 4180 + Electron)...
call npm run dev

echo.
echo [本机资源管理器] App closed.
pause
