using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace OzkayaPDKS
{
    internal static class Program
    {
        public static string DataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OzkayaPDKS");
        static Mutex mutex;
        public static EventWaitHandle ShowSignal;

        public static void CrashLog(string m)
        {
            try
            {
                string d = Path.Combine(DataDir, "veri"); Directory.CreateDirectory(d);
                File.AppendAllText(Path.Combine(d, "hata.log"), DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + m + Environment.NewLine);
            }
            catch { }
        }

        [STAThread]
        static void Main(string[] args)
        {
            mutex = new Mutex(true, "OzkayaPDKS_TekKopya", out bool created);
            ShowSignal = new EventWaitHandle(false, EventResetMode.AutoReset, "OzkayaPDKS_Goster");
            if (!created) { ShowSignal.Set(); return; } // zaten açık: pencereyi öne getir

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            // Beklenmeyen hatalar program klasörüne yazılır (veri\hata.log)
            AppDomain.CurrentDomain.UnhandledException += (s, e) => CrashLog("COKME " + e.ExceptionObject);
            Application.ThreadException += (s, e) => CrashLog("ARAYUZ " + e.Exception);
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);

            try
            {
                Store.Load(Path.Combine(DataDir, "veri"));
                FirstRun();
                Server.Start();
                Sync.Start();
                Updater.Start();
            }
            catch (Exception ex)
            {
                MessageBox.Show("Program başlatılamadı:\n\n" + ex.Message, "Personel Takibi", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            SetAutoStart(false); // program arka planda çalışmaz; Windows açılışında da kendiliğinden başlamaz
            Application.Run(new MainForm());
            GC.KeepAlive(mutex);
        }

        static void FirstRun()
        {
            if ((bool?)Store.State["kuruldu"] == true) return;
            // 1) Eski web sitesinden indirilen kayıtları al
            try
            {
                foreach (var f in new[] { @"C:\PDKS Kopru\bulut-aktarim.json", @"C:\impro\PDKS Kopru\bulut-aktarim.json" })
                    if (File.Exists(f)) { Store.ImportCloudExport(f); break; }
            }
            catch { }
            // 2) Eski köprüyü durdur ve otomatik başlamasını kaldır (artık bu program cihazla doğrudan konuşuyor)
            try
            {
                string lnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "PDKS Kopru.lnk");
                if (File.Exists(lnk)) File.Delete(lnk);
                var psi = new ProcessStartInfo("powershell.exe",
                    "-NoProfile -Command \"Get-CimInstance Win32_Process -Filter \\\"Name='powershell.exe'\\\" | Where-Object { $_.CommandLine -like '*kopru.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }\"")
                { CreateNoWindow = true, UseShellExecute = false, WindowStyle = ProcessWindowStyle.Hidden };
                Process.Start(psi)?.WaitForExit(15000);
            }
            catch { }
            Store.State["kuruldu"] = true;
            Store.State["kurulumTarihi"] = DateTime.Now.ToString("yyyy-MM-dd HH:mm");
            Store.SaveState();
        }

        public static void SetAutoStart(bool on)
        {
            try
            {
                using (var k = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
                {
                    if (on) k.SetValue("OzkayaPDKS", "\"" + Application.ExecutablePath + "\" /arka");
                    else k.DeleteValue("OzkayaPDKS", false);
                }
            }
            catch { }
        }
    }
}
