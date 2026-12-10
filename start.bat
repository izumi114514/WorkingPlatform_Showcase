@echo off
chcp 65001 >nul
call "%~dp0tools\start_server.bat" --open-browser
if errorlevel 1 pause
