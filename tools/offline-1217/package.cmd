@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
if not exist "source\tools\package_mock.mjs" goto fail
if /i "%~1"=="--check" (
  node "source\tools\package_mock.mjs" --check
  if errorlevel 1 goto fail
  popd
  exit /b 0
)
node "source\tools\package_mock.mjs" --platform windows --out "build" --prepare
if errorlevel 1 goto fail
echo Package created in the build folder.
popd
pause
exit /b 0
:fail
echo Could not package. Check source files and Node.js 22.18 or newer.
popd
if /i not "%~1"=="--check" pause
exit /b 1
