@echo off
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\PDKS Kopru.lnk" >nul 2>&1
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -like '*kopru.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
echo PDKS Kopru durduruldu ve otomatik baslatma kaldirildi.
pause
