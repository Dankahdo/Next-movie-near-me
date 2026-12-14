@echo off
cd /d "%~dp0"
start "" http://localhost:4830
node server.js
pause
