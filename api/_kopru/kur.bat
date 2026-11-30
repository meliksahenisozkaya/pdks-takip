@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo  PDKS Kopru kuruluyor...
echo.
if not exist "ayar.json" (
  echo  HATA: ayar.json yok. Siteden Ayarlar ^> Kopru bolumundeki bilgileri ayar.json dosyasina yazin.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup')+'\PDKS Kopru.lnk'); $s.TargetPath='wscript.exe'; $s.Arguments='"%~dp0baslat.vbs"'; $s.WorkingDirectory='%~dp0'; $s.Save()"
echo  - Bilgisayar acilinca otomatik baslayacak.
echo  - Simdi cihaz testi yapiliyor...
echo.
"%SystemRoot%\SysWOW64\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0kopru.ps1" -test -goster
echo.
wscript.exe "%~dp0baslat.vbs"
echo  Kopru arka planda calisiyor. Bu pencereyi kapatabilirsiniz.
pause
