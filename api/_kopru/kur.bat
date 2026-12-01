@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo  PDKS Kopru kuruluyor...
echo.
if not exist "ayar.json" (
  echo  HATA: ayar.json yok. Paketi siteden Ayarlar bolumunden indirin.
  pause
  exit /b 1
)
rem Baslangic kisayolu dogrudan baslat.vbs dosyasini gosterir (klasor adindaki bosluk sorun olmasin)
set "KOPRU_DIR=%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$d=$env:KOPRU_DIR; $s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup')+'\PDKS Kopru.lnk'); $s.TargetPath=(Join-Path $d 'baslat.vbs'); $s.Arguments=''; $s.WorkingDirectory=$d; $s.Save()"
echo  - Bilgisayar acilinca otomatik baslayacak.
echo  - Simdi cihaz testi yapiliyor...
echo.
"%SystemRoot%\SysWOW64\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0kopru.ps1" -test -goster
echo.
start "" "%~dp0baslat.vbs"
echo  Kopru arka planda calisiyor. Bu pencereyi kapatabilirsiniz.
pause
