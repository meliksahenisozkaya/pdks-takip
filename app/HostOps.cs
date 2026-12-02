using System;
using Newtonsoft.Json.Linq;

namespace OzkayaPDKS
{
    // Pencere programının (Windows: WinForms, Mac: Swift) dosya seçtikten sonra yaptırdığı işler.
    public static class HostOps
    {
        public static string BackupFileName(bool yearly)
        {
            return yearly ? "Ozkaya-PDKS-" + Store.Period + "-Donem-Yedegi.zip" : "Ozkaya-PDKS-Yedek-" + DateTime.Now.ToString("yyyy-MM-dd") + ".zip";
        }

        public static string BackupTitle(bool yearly)
        {
            return yearly ? Store.Period + " dönemi yıllık yedeğini kaydet (USB bellek veya başka bir disk önerilir)" : "Yedeği kaydet (USB bellek veya başka bir disk önerilir)";
        }

        public static JObject Backup(string path, bool yearly)
        {
            try
            {
                int year = Store.Period;
                Store.WriteBackup(path, yearly ? year : 0);
                if (yearly) Store.CloseYear();
                lock (Store.Lock)
                {
                    Store.State["lastBackupMonth"] = Store.CurrentMonth();
                    Store.State["lastBackupAt"] = DateTime.Now.ToString("yyyy-MM-dd HH:mm");
                    Store.State["lastBackupPath"] = path;
                    Store.SaveState();
                }
                return new JObject { ["type"] = "backup", ["ok"] = true, ["path"] = path, ["closed"] = yearly ? year : 0 };
            }
            catch (Exception ex) { return new JObject { ["type"] = "backup", ["ok"] = false, ["error"] = ex.Message }; }
        }

        public static JObject Restore(string path)
        {
            try { Store.RestoreBackup(path); return new JObject { ["type"] = "restore", ["ok"] = true }; }
            catch (Exception ex) { return new JObject { ["type"] = "restore", ["ok"] = false, ["error"] = ex.Message }; }
        }
    }
}
