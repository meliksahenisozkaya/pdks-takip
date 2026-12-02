using System;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Security.Cryptography;
using System.Threading;
using Newtonsoft.Json.Linq;

namespace OzkayaPDKS
{
    // Mac: GitHub'daki son sürümün Mac dosyasını (Ozkaya-PDKS-Mac.zip) denetler, indirir, doğrular ve açar.
    // Eski uygulamanın yerine koyma ve yeniden açma işini pencere programı (Swift) yapar.
    public static class Updater
    {
        const string Api = "https://api.github.com/repos/meliksahenisozkaya/pdks-takip/releases/latest";
        const string Asset = "Ozkaya-PDKS-Mac.zip";
        static string latest, url, digest, error;
        static DateTime checkedAt;
        static readonly HttpClient Http = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };

        public static Version Current { get { return typeof(Updater).Assembly.GetName().Version; } }

        public static void Start()
        {
            Http.DefaultRequestHeaders.UserAgent.ParseAdd("OzkayaPDKS-Mac/" + Current.ToString(3));
            new Thread(() => { while (true) { Check(); Thread.Sleep(TimeSpan.FromHours(3)); } }) { IsBackground = true }.Start();
        }

        public static void Check()
        {
            try
            {
                var req = new HttpRequestMessage(HttpMethod.Get, Api);
                req.Headers.Accept.ParseAdd("application/vnd.github+json");
                var j = JObject.Parse(Http.Send(req).EnsureSuccessStatusCode().Content.ReadAsStringAsync().Result);
                string tag = ((string)j["tag_name"] ?? "").TrimStart('v');
                string u = null, dg = null;
                foreach (var a in (JArray)j["assets"] ?? new JArray())
                    if ((string)a["name"] == Asset) { u = (string)a["browser_download_url"]; dg = (string)a["digest"]; break; }
                latest = tag; url = u; digest = dg; error = null;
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

        // Yeni sürümü indirir, doğrular, geçici klasöre açar ve yeni .app yolunu döndürür
        public static string DownloadAndExtract()
        {
            if (!Available()) throw new Exception("Yeni sürüm bulunamadı.");
            string dir = Path.Combine(Path.GetTempPath(), "ozkaya-pdks-guncelleme-" + latest);
            try { if (Directory.Exists(dir)) Directory.Delete(dir, true); } catch { }
            Directory.CreateDirectory(dir);
            string zip = Path.Combine(dir, Asset);
            using (var s = Http.GetStreamAsync(url).Result)
            using (var f = File.Create(zip)) s.CopyTo(f);
            if (!string.IsNullOrEmpty(digest) && digest.StartsWith("sha256:"))
            {
                string want = digest.Substring(7).ToLowerInvariant();
                using (var f = File.OpenRead(zip))
                {
                    string got = Convert.ToHexString(SHA256.HashData(f)).ToLowerInvariant();
                    if (got != want) throw new Exception("İndirilen dosya doğrulanamadı, güncelleme iptal edildi.");
                }
            }
            // ditto, Mac uygulama paketindeki izinleri ve bağlantıları korur
            var p = Process.Start(new ProcessStartInfo("/usr/bin/ditto", "-x -k \"" + zip + "\" \"" + dir + "\"") { UseShellExecute = false });
            p.WaitForExit(120000);
            if (p.ExitCode != 0) throw new Exception("Güncelleme dosyası açılamadı.");
            string app = Path.Combine(dir, "Ozkaya PDKS.app");
            if (!Directory.Exists(app)) throw new Exception("Güncelleme paketinde uygulama bulunamadı.");
            return app;
        }
    }
}
