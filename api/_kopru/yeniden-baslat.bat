@echo off
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -like '*kopru.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
timeout /t 2 >nul
wscript.exe "%~dp0baslat.vbs"
echo PDKS Kopru yeniden baslatildi.
timeout /t 3 >nul
