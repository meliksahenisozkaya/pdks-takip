using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Threading;
using Newtonsoft.Json.Linq;

namespace OzkayaPDKS
{
    // GitHub'daki son sürümü kontrol eder. Güncelleme sadece kullanıcı "Güncelle"ye basınca kurulur.
    public static class Updater
    {
        const string Api = "https://api.github.com/repos/meliksahenisozkaya/pdks-takip/releases/latest";
        static string latest, url, digest, error;
        static DateTime checkedAt;

        public static Version Current { get { return typeof(Updater).Assembly.GetName().Version; } }

        public static void Start()
        {
            var t = new Thread(() => { while (true) { Check(); Thread.Sleep(TimeSpan.FromHours(3)); } }) { IsBackground = true };
            t.Start();
        }

        static WebClient Client()
        {
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            var w = new WebClient();
            w.Headers[HttpRequestHeader.UserAgent] = "OzkayaPDKS/" + Current.ToString(3);
            return w;
        }

        public static void Check()
        {
            try
            {
                using (var w = Client())
                {
                    w.Headers[HttpRequestHeader.Accept] = "application/vnd.github+json";
                    var j = JObject.Parse(w.DownloadString(Api));
                    string tag = ((string)j["tag_name"] ?? "").TrimStart('v');
                    string u = null, dg = null;
                    foreach (var a in (JArray)j["assets"] ?? new JArray())
                        if (((string)a["name"] ?? "").EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) { u = (string)a["browser_download_url"]; dg = (string)a["digest"]; break; }
                    latest = tag; url = u; digest = dg; error = null;
                }
            }
            catch (Exception ex) { error = ex.Message; }
            checkedAt = DateTime.Now;
        }

        public static bool Available()
        {
            return latest != null && url != null && Version.TryParse(latest, out Version v) && v > Current;
        }

        public static JObject Info()
        {
            return new JObject
            {
                ["current"] = Current.ToString(3),
                ["latest"] = latest,
                ["available"] = Available(),
                ["checkedAt"] = checkedAt == DateTime.MinValue ? null : checkedAt.ToString("yyyy-MM-dd HH:mm"),
                ["error"] = error,
            };
        }

        // Yeni kurulum dosyasını indirir, doğrular ve sessiz kurulumu başlatır. Kurulum programı kapatıp yeniden açar.
        public static void DownloadAndRun()
        {
            if (!Available()) throw new Exception("Yeni sürüm bulunamadı.");
            string file = Path.Combine(Path.GetTempPath(), "Ozkaya-PDKS-Kurulum-" + latest + ".exe");
            using (var w = Client()) w.DownloadFile(url, file);
            if (!string.IsNullOrEmpty(digest) && digest.StartsWith("sha256:"))
            {
                string want = digest.Substring(7).ToLowerInvariant();
                using (var sha = SHA256.Create())
                using (var f = File.OpenRead(file))
                {
                    string got = BitConverter.ToString(sha.ComputeHash(f)).Replace("-", "").ToLowerInvariant();
                    if (got != want) { try { File.Delete(file); } catch { } throw new Exception("İndirilen dosya doğrulanamadı, güncelleme iptal edildi."); }
                }
            }
            Process.Start(new ProcessStartInfo(file, "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS") { UseShellExecute = true });
        }
    }
}
