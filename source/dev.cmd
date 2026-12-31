@echo off
setlocal
pushd "%~dp0" || exit /b 1
call npm.cmd run tauri dev
set "saltlog_dev_exit=%errorlevel%"
popd
if not "%saltlog_dev_exit%"=="0" pause
exit /b %saltlog_dev_exit%
