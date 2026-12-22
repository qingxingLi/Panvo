@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul

echo ============================================================
echo   Panvo Windows E2E 自动化与核显验收工具
echo ============================================================
echo.

cd /d "%~dp0.."
set "REPO_ROOT=%CD%"

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js，请先安装 Node.js 20+ 后重试：https://nodejs.org/
  pause
  exit /b 1
)

for /f "delims=" %%v in ('node -v') do set "NODE_VER=%%v"
echo [信息] Node.js 版本: %NODE_VER%

if not exist "%REPO_ROOT%\node_modules\playwright-core\package.json" (
  echo [信息] 未检测到 playwright-core，正在安装依赖（不下载多余浏览器）...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo [错误] npm install 失败，请检查网络连接后重试。
    pause
    exit /b 1
  )
)

set "EXE_ARG="
set "EXTRA_ARGS="
set "NO_OPEN=0"

:parse_args
if "%~1"=="" goto done_args
set "CUR=%~1"
if /I "%CUR%"=="--no-open" (
  set "NO_OPEN=1"
) else if /I "%CUR:~0,6%"=="--exe=" (
  set "EXE_ARG=%CUR%"
) else if /I "%CUR:~0,2%"=="--" (
  set "EXTRA_ARGS=!EXTRA_ARGS! "%CUR%""
) else if exist "%CUR%" (
  set "EXE_ARG=--exe=%CUR%"
) else (
  set "EXTRA_ARGS=!EXTRA_ARGS! "%CUR%""
)
shift
goto parse_args
:done_args

if "%EXE_ARG%"=="" (
  if exist "%REPO_ROOT%\dist\Panvo-win32-x64\Panvo.exe" (
    echo [提示] 检测到已打包的便携版: dist\Panvo-win32-x64\Panvo.exe
    set "EXE_ARG=--exe=%REPO_ROOT%\dist\Panvo-win32-x64\Panvo.exe"
  ) else (
    echo [提示] 未指定 Panvo.exe，将以当前仓库开发模式 ^(electron .^) 启动测试。
    echo        如需测试打包版，可直接把 Panvo.exe 拖到本脚本上运行。
  )
)

echo.
if "%EXE_ARG%"=="" (
  echo [执行] node scripts\win-e2e-smoke.js %EXTRA_ARGS%
  node "%REPO_ROOT%\scripts\win-e2e-smoke.js" %EXTRA_ARGS%
) else (
  echo [执行] node scripts\win-e2e-smoke.js "%EXE_ARG%" %EXTRA_ARGS%
  node "%REPO_ROOT%\scripts\win-e2e-smoke.js" "%EXE_ARG%" %EXTRA_ARGS%
)
set "TEST_EXIT=%ERRORLEVEL%"

set "LATEST_REPORT="
if exist "%REPO_ROOT%\test-results" (
  for /f "delims=" %%d in ('dir /b /ad /o-n "%REPO_ROOT%\test-results\win-e2e-*" 2^>nul') do (
    if not defined LATEST_REPORT set "LATEST_REPORT=%REPO_ROOT%\test-results\%%d"
  )
)

echo.
if defined LATEST_REPORT (
  echo [报告目录] %LATEST_REPORT%
  if "%NO_OPEN%"=="0" if /I not "%CI%"=="true" (
    start "" explorer "%LATEST_REPORT%"
  )
)

if not "%TEST_EXIT%"=="0" (
  echo [结果] 部分用例未通过（退出码 %TEST_EXIT%），请查看报告与 logs\panvo-*.log。
  if /I not "%CI%"=="true" pause
  exit /b %TEST_EXIT%
)

echo [结果] 全部用例 PASS！
if /I not "%CI%"=="true" pause
exit /b 0
