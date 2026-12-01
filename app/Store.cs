using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace OzkayaPDKS
{
    // Tüm veriler bu bilgisayarda, JSON dosyalarında durur.
    public static class Store
    {
        public static readonly object Lock = new object();
        public static string Dir;
        public static JObject Settings;
        public static JArray Personnel;
        public static Dictionary<string, JObject> Logs = new Dictionary<string, JObject>(); // "personelNo|yyyy-MM-dd HH:mm:ss"
        public static JObject State;

        static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);
        static string P(string n) { return Path.Combine(Dir, n); }

        public static JObject DefaultSettings()
        {
            return JObject.Parse(@"{
  ""companyName"": ""Özkaya Gıda"", ""syncMinutes"": 5,
  ""device"": { ""ip"": ""192.168.2.225"", ""port"": 5005, ""machineNo"": 1, ""password"": 0 },
  ""rules"": { ""shiftStart"": ""08:00"", ""shiftEnd"": ""18:00"", ""breakMin"": 60, ""lateTol"": 5, ""earlyTol"": 5,
    ""workDays"": [1,2,3,4,5,6], ""dayStartHour"": 5, ""dupMin"": 2, ""minOvertime"": 15,
    ""breaks"": { ""tea1"": ""10:00"", ""tea1End"": ""10:15"", ""lunch"": ""12:30"", ""lunchEnd"": ""13:15"", ""tea2"": ""15:30"", ""tea2End"": ""15:45"" } }
}");
        }

        public static void Load(string dir)
        {
            Dir = dir;
            Directory.CreateDirectory(dir);
            Directory.CreateDirectory(P("otomatik-yedek"));
            lock (Lock)
            {
                Settings = ReadJ(P("ayarlar.json")) as JObject ?? DefaultSettings();
                var def = DefaultSettings();
                foreach (var kv in def) if (Settings[kv.Key] == null) Settings[kv.Key] = kv.Value;
                foreach (var kv in (JObject)def["rules"]) if (Settings["rules"][kv.Key] == null) Settings["rules"][kv.Key] = kv.Value;
                Personnel = ReadJ(P("personel.json")) as JArray ?? new JArray();
                State = ReadJ(P("durum.json")) as JObject ?? new JObject();
                Logs.Clear();
                var lj = ReadJ(P("hareketler.json")) as JObject;
                if (lj != null) foreach (var kv in lj) if (kv.Value is JObject o) Logs[kv.Key] = o;
            }
        }

        static JToken ReadJ(string f)
        {
            try { if (File.Exists(f)) return JToken.Parse(File.ReadAllText(f, Encoding.UTF8)); } catch { }
            try { if (File.Exists(f + ".bak")) return JToken.Parse(File.ReadAllText(f + ".bak", Encoding.UTF8)); } catch { }
            return null;
        }

        static void WriteJ(string f, JToken t)
        {
            string tmp = f + ".tmp";
            File.WriteAllText(tmp, t.ToString(Formatting.Indented), Utf8);
            if (File.Exists(f)) { try { File.Replace(tmp, f, f + ".bak"); return; } catch { } File.Copy(tmp, f, true); File.Delete(tmp); }
            else File.Move(tmp, f);
        }

        public static void SaveSettings() { lock (Lock) WriteJ(P("ayarlar.json"), Settings); }
        public static void SavePersonnel() { lock (Lock) WriteJ(P("personel.json"), Personnel); }
        public static void SaveState() { lock (Lock) WriteJ(P("durum.json"), State); }
        public static void SaveLogs()
        {
            lock (Lock)
            {
                var o = new JObject();
                foreach (var kv in Logs.OrderBy(k => k.Key.Split('|')[1]).ThenBy(k => k.Key)) o[kv.Key] = kv.Value;
                WriteJ(P("hareketler.json"), o);
            }
        }

        public static DeviceConfig DeviceCfg()
        {
            var d = Settings["device"] as JObject ?? new JObject();
            return new DeviceConfig
            {
                Ip = (string)d["ip"] ?? "192.168.2.225",
                Port = (int?)d["port"] ?? 5005,
                Machine = (int?)d["machineNo"] ?? 1,
                Password = (int?)d["password"] ?? 0,
            };
        }

        // Cihazdan gelenleri ekle (silinmiş işaretli olanlara dokunma)
        public static int AddDevice(IEnumerable<DevLog> list)
        {
            int n = 0;
            lock (Lock)
            {
                foreach (var l in list)
                {
                    if (l.U <= 0) continue;
                    string k = l.U + "|" + l.T;
                    if (Logs.ContainsKey(k)) continue;
                    Logs[k] = new JObject { ["s"] = "C", ["v"] = l.V };
                    n++;
                }
                if (n > 0) SaveLogs();
            }
            return n;
        }

        // İlk açılışta: eski web sitesinden indirilen kayıtları içe al
        public static int ImportCloudExport(string file)
        {
            var j = ReadJ(file) as JObject;
            if (j == null) return 0;
            int n = 0;
            lock (Lock)
            {
                if (j["settings"] is JObject s)
                {
                    if (s["rules"] is JObject r) Settings["rules"] = r;
                    if (s["syncMinutes"] != null) Settings["syncMinutes"] = s["syncMinutes"];
                    if (s["device"] is JObject d) Settings["device"] = d;
                    if (!string.IsNullOrEmpty((string)s["companyName"])) Settings["companyName"] = s["companyName"];
                }
                if (j["personnel"] is JArray p && p.Count > 0 && Personnel.Count == 0) Personnel = p;
                if (j["logs"] is JObject lj)
                    foreach (var kv in lj) if (!Logs.ContainsKey(kv.Key) && kv.Value is JObject o) { Logs[kv.Key] = o; n++; }
                SaveSettings(); SavePersonnel(); SaveLogs();
            }
            return n;
        }

        // Eski impro / Bilgi Aktar metin dosyaları: 001,000002,03,2026/11/28,22:46:12
        public static int[] ImportImproFiles()
        {
            var files = new List<string>();
            foreach (var d in new[] { @"C:\impro\Bilgi Aktar V3.0", @"C:\impro\Bilgi Aktar V3.0\Backup", @"C:\impro\Bilgi Aktar", @"C:\impro\Bilgi Aktar\Backup", @"C:\impro\Bilgi Aktar V2.0" })
                try { if (Directory.Exists(d)) files.AddRange(Directory.GetFiles(d, "*.txt")); } catch { }
            try { if (Directory.Exists(@"C:\impro\www.improzaman.com\Temp")) files.AddRange(Directory.GetFiles(@"C:\impro\www.improzaman.com\Temp", "*.Tnf")); } catch { }
            var fmts = new[] { "yyyy/MM/dd HH:mm:ss", "yyyy-MM-dd HH:mm:ss", "dd.MM.yyyy HH:mm:ss", "dd/MM/yyyy HH:mm:ss" };
            int total = 0, added = 0;
            lock (Lock)
            {
                foreach (var f in files)
                {
                    string[] lines; try { lines = File.ReadAllLines(f, Encoding.Default); } catch { continue; }
                    foreach (var raw in lines)
                    {
                        var p = raw.Trim().Split(',', ';', '\t');
                        if (p.Length < 5 || !int.TryParse(p[1].Trim(), out int u) || u <= 0) continue;
                        if (!DateTime.TryParseExact(p[3].Trim() + " " + p[4].Trim(), fmts, CultureInfo.InvariantCulture, DateTimeStyles.None, out DateTime dt)) continue;
                        total++;
                        string k = u + "|" + dt.ToString("yyyy-MM-dd HH:mm:ss");
                        if (Logs.ContainsKey(k)) continue;
                        int.TryParse(p[2].Trim(), out int v);
                        Logs[k] = new JObject { ["s"] = "I", ["v"] = v };
                        added++;
                    }
                }
                if (added > 0) SaveLogs();
            }
            return new[] { total, added };
        }

        // ---- Yedekleme ----
        public static void WriteBackup(string zipPath)
        {
            lock (Lock)
            {
                SaveSettings(); SavePersonnel(); SaveLogs();
                string tmp = zipPath + ".tmp";
                if (File.Exists(tmp)) File.Delete(tmp);
                using (var z = ZipFile.Open(tmp, ZipArchiveMode.Create))
                {
                    foreach (var n in new[] { "ayarlar.json", "personel.json", "hareketler.json" })
                        if (File.Exists(P(n))) z.CreateEntryFromFile(P(n), n);
                    var info = z.CreateEntry("yedek-bilgisi.txt");
                    using (var w = new StreamWriter(info.Open(), Utf8))
                        w.Write("Özkaya Personel Takip yedeği\r\nTarih: " + DateTime.Now.ToString("dd.MM.yyyy HH:mm") + "\r\nHareket sayısı: " + Logs.Count + "\r\nPersonel sayısı: " + Personnel.Count + "\r\n");
                }
                if (File.Exists(zipPath)) File.Delete(zipPath);
                File.Move(tmp, zipPath);
            }
        }

        public static void RestoreBackup(string zipPath)
        {
            lock (Lock)
            {
                using (var z = ZipFile.OpenRead(zipPath))
                {
                    if (z.GetEntry("hareketler.json") == null) throw new Exception("Bu dosya geçerli bir Özkaya Personel Takip yedeği değil.");
                    // Önce mevcut durumu otomatik yedeğe al
                    WriteBackup(P("otomatik-yedek\\geri-yukleme-oncesi-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".zip"));
                    foreach (var n in new[] { "ayarlar.json", "personel.json", "hareketler.json" })
                    {
                        var e = z.GetEntry(n); if (e == null) continue;
                        string tmp = P(n + ".geri");
                        e.ExtractToFile(tmp, true);
                        JToken.Parse(File.ReadAllText(tmp, Encoding.UTF8)); // geçerli mi
                        File.Copy(tmp, P(n), true); File.Delete(tmp);
                    }
                }
                string month = (string)State["lastBackupMonth"];
                Load(Dir);
                if (month != null) { State["lastBackupMonth"] = month; SaveState(); }
            }
        }

        // Her gün bir otomatik yedek (son 45 gün saklanır). Aylık zorunlu yedek ise kullanıcının seçtiği yere (USB vb.) alınır.
        public static void DailyAutoBackup()
        {
            try
            {
                string f = P("otomatik-yedek\\" + DateTime.Now.ToString("yyyy-MM-dd") + ".zip");
                if (!File.Exists(f)) WriteBackup(f);
                foreach (var x in Directory.GetFiles(P("otomatik-yedek"), "*.zip"))
                    if (File.GetCreationTime(x) < DateTime.Now.AddDays(-45)) File.Delete(x);
            }
            catch { }
        }

        public static string CurrentMonth() { return DateTime.Now.ToString("yyyy-MM"); }

        public static bool BackupNeeded()
        {
            lock (Lock)
            {
                string last = (string)State["lastBackupMonth"];
                if (last == null) { State["lastBackupMonth"] = CurrentMonth(); SaveState(); return false; } // ilk kurulum ayı
                return string.CompareOrdinal(last, CurrentMonth()) < 0;
            }
        }
    }
}
