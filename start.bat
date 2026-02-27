@echo off
title SyncPlay Server
echo.
echo  Starting SyncPlay server...
echo.

:: Try Node.js first
where node >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    node serve.js
    goto :end
)

:: Try Python 3
where python >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    echo  Using Python HTTP server on port 3000...
    echo  Open http://YOUR-PC-IP:3000 on your devices
    echo.
    python -m http.server 3000 --bind 0.0.0.0
    goto :end
)

:: Try Python via py launcher
where py >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    echo  Using Python HTTP server on port 3000...
    echo  Open http://YOUR-PC-IP:3000 on your devices
    echo.
    py -m http.server 3000 --bind 0.0.0.0
    goto :end
)

echo.
echo  ERROR: Neither Node.js nor Python found!
echo  Please install Node.js from https://nodejs.org
echo.
pause

:end
