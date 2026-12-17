@echo off
chcp 65001 >nul
cd /d "%~dp0"
py -c "import hid, flask" 2>nul || py -m pip install hidapi flask
py app.py
pause
