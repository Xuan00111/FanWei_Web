@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
for %%F in (review.html index.html mobile.html) do (
  if not exist "%%F" goto missing
  if %%~zF EQU 0 goto missing
)
if /i "%~1"=="--check" (
  echo Sendex 360: three offline pages found.
) else (
  start "" "%CD%\review.html"
  if errorlevel 1 goto missing
)
popd
exit /b 0
:missing
echo Extract the entire ZIP and open review.html in a browser.
if /i not "%~1"=="--check" pause
popd
exit /b 1
