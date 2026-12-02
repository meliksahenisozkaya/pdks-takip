using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Threading;
using Newtonsoft.Json.Linq;

namespace OzkayaPDKS
{
    // Mac: arka plandaki veri sunucusu. Pencereyi Swift programı açar; bu süreç onun alt sürecidir.
    // Pencere programı kapanınca (stdin kapanır) bu da kapanır.
    internal static class Program
    {
        public static string DataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Library", "Application Support", "OzkayaPDKS");

        static int Main(string[] args)
        {
            try
            {
                Directory.CreateDirectory(DataDir);
                AppDomain.CurrentDomain.UnhandledException += (s, e) => Log("COKTU " + e.ExceptionObject);
                Server.Log = Log;
                Log("basladi " + Sync.Version + " " + System.Runtime.InteropServices.RuntimeInformation.OSDescription + " " + System.Runtime.InteropServices.RuntimeInformation.ProcessArchitecture);
                Store.Load(Path.Combine(DataDir, "veri"));
                Server.HostKey = Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
                Server.HostRoute = Host;
                Server.Start();
                Sync.Start();
                Updater.Start();
            }
            catch (Exception ex)
            {
                Log("BASLATILAMADI " + ex);
                Console.WriteLine("HATA=" + ex.Message.Replace("\n", " "));
                Console.Out.Flush();
                return 1;
            }
            Console.WriteLine("PORT=" + Server.Port);
            Console.WriteLine("KEY=" + Server.HostKey);
            Console.WriteLine("DATA=" + Store.Dir);
            Console.Out.Flush();
            // Pencere programı (Swift) kapanınca bu süreç de kapanır: onun süreç numarasını izleriz.
            // (Giriş kanalının kapanmasını beklemek Mac'te güvenilir değil; erken kapanıp sunucuyu düşürüyordu.)
            int parent = 0;
            for (int i = 0; i + 1 < args.Length; i++) if (args[i] == "--parent") int.TryParse(args[i + 1], out parent);
            if (parent <= 0) { Log("ust surec verilmedi, suresiz calisiyor"); Thread.Sleep(Timeout.Infinite); }
            while (true)
            {
                Thread.Sleep(2000);
                bool alive;
                try { using (var pr = Process.GetProcessById(parent)) alive = !pr.HasExited; } catch { alive = false; }
                if (!alive) break;
            }
            Log("kapandi (pencere programi kapandi)");
            return 0;
        }

        static readonly object LogGate = new object();
        public static void Log(string m)
        {
            try
            {
                lock (LogGate)
                {
                    string f = Path.Combine(DataDir, "sunucu.log");
                    if (File.Exists(f) && new FileInfo(f).Length > 2_000_000) File.Delete(f);
                    File.AppendAllText(f, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + m + Environment.NewLine);
                }
            }
            catch { }
        }

        static JObject Host(JObject m)
        {
            string op = (string)m["op"];
            switch (op)
            {
                case "backupName":
                    {
                        bool y = (string)m["kind"] == "year";
                        return new JObject { ["ok"] = true, ["name"] = HostOps.BackupFileName(y), ["title"] = HostOps.BackupTitle(y) };
                    }
                case "backup": return HostOps.Backup((string)m["path"], (string)m["kind"] == "year");
                case "restore": return HostOps.Restore((string)m["path"]);
                case "update":
                    try { return new JObject { ["type"] = "update", ["ok"] = true, ["app"] = Updater.DownloadAndExtract() }; }
                    catch (Exception ex) { return new JObject { ["type"] = "update", ["ok"] = false, ["error"] = ex.Message }; }
                default: return new JObject { ["ok"] = false, ["error"] = "bilinmeyen işlem" };
            }
        }
    }
}
