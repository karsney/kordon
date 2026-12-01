@echo off
setlocal enabledelayedexpansion

set "VC_BIN=%USERPROFILE%\.msvc\tools\VC\Tools\MSVC\14.44.35207\bin\Hostx64\x64"
set "VC_INC=%USERPROFILE%\.msvc\tools\VC\Tools\MSVC\14.44.35207\include"
set "VC_LIB=%USERPROFILE%\.msvc\tools\VC\Tools\MSVC\14.44.35207\lib\x64"

set "XWIN_ROOT=%USERPROFILE%\.msvc\xwin"
set "SDK_BIN=%USERPROFILE%\.msvc\sdk-buildtools\bin\10.0.26100.0\x64"

set "PATH=%VC_BIN%;%SDK_BIN%;C:\Program Files\nodejs;%USERPROFILE%\.cargo\bin;%PATH%"
set "INCLUDE=%VC_INC%;%XWIN_ROOT%\crt\include;%XWIN_ROOT%\sdk\include\ucrt;%XWIN_ROOT%\sdk\include\shared;%XWIN_ROOT%\sdk\include\um;%XWIN_ROOT%\sdk\include\winrt;%XWIN_ROOT%\sdk\include\cppwinrt"
set "LIB=%VC_LIB%;%XWIN_ROOT%\crt\lib\x64;%XWIN_ROOT%\sdk\lib\ucrt\x64;%XWIN_ROOT%\sdk\lib\um\x64"

set "CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER=%VC_BIN%\link.exe"
set "CC_x86_64_pc_windows_msvc=%VC_BIN%\cl.exe"
set "CXX_x86_64_pc_windows_msvc=%VC_BIN%\cl.exe"
set "AR_x86_64_pc_windows_msvc=%VC_BIN%\lib.exe"
set "RC=%SDK_BIN%\rc.exe"

set "TAURI_SIGNING_PRIVATE_KEY=%USERPROFILE%\.tauri\kordon.key"
set "TAURI_SIGNING_PRIVATE_KEY_PASSWORD="

cd /d "%~dp0.."
call npx.cmd tauri build %*
exit /b %ERRORLEVEL%
