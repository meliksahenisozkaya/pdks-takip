using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace OzkayaPDKS
{
    // Arayüz için sadece bu bilgisayardan (127.0.0.1) erişilen küçük yerel sunucu.
    // Uçlar eski web sitesiyle aynı, böylece arayüz kodu aynen çalışır.
    public static class Server
    {
        public static int Port;
        static TcpListener listener;
        static string WebDir;
        static readonly Dictionary<string, JObject> Results = new Dictionary<string, JObject>();
        // Mac kabuğu için: pencere programı (Swift) yedek/geri yükleme/güncelleme işlerini bu uçtan ister
        public static string HostKey;
        public static Func<JObject, JObject> HostRoute;

        public static void Start()
        {
            WebDir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "web");
            for (int p = 48150; p < 48190; p++)
            {
                try { listener = new TcpListener(IPAddress.Loopback, p); listener.Start(); Port = p; break; }
                catch { listener = null; }
            }
            if (listener == null) throw new Exception("Yerel bağlantı noktası açılamadı.");
            var t = new Thread(() =>
            {
                while (true)
                {
                    try { var c = listener.AcceptTcpClient(); new Thread(() => Handle(c)) { IsBackground = true }.Start(); }
                    catch { Thread.Sleep(200); }
                }
            }) { IsBackground = true };
            t.Start();
        }

        static string ReadLine(Stream s)
        {
            var b = new List<byte>();
            while (true)
            {
                int x = s.ReadByte();
                if (x < 0) return b.Count == 0 ? null : Encoding.UTF8.GetString(b.ToArray());
                if (x == '\n') break;
                if (x != '\r') b.Add((byte)x);
                if (b.Count > 16384) return null;
            }
            return Encoding.UTF8.GetString(b.ToArray());
        }

        public static Action<string> Log;
        static void L(string m) { try { Log?.Invoke(m); } catch { } }

        // Bağlantıyı açık tutarak (keep-alive) birden çok isteği sırayla yanıtlar. Her yanıttan sonra bağlantıyı
        // hemen kapatmak, Mac'in ağ katmanında "Load failed" hatasına yol açabiliyordu.
        static void Handle(TcpClient c)
        {
            try
            {
                using (c)
                {
                    c.NoDelay = true;
                    c.ReceiveTimeout = 20000; c.SendTimeout = 30000;
                    var ns = c.GetStream();
                    var rs = new BufferedStream(ns, 16384);
                    while (true)
                    {
                        string first;
                        try { first = ReadLine(rs); } catch (IOException) { break; }
                        if (first == null) break;
                        if (first.Length == 0) continue;
                        var parts = first.Split(' ');
                        if (parts.Length < 2) break;
                        string method = parts[0], url = parts[1];
                        int qi = url.IndexOf('?');
                        string path = Uri.UnescapeDataString(qi >= 0 ? url.Substring(0, qi) : url);
                        var query = new Dictionary<string, string>();
                        if (qi >= 0)
                            foreach (var kv in url.Substring(qi + 1).Split('&'))
                            {
                                int i = kv.IndexOf('=');
                                if (i > 0) query[Uri.UnescapeDataString(kv.Substring(0, i))] = Uri.UnescapeDataString(kv.Substring(i + 1).Replace('+', ' '));
                            }
                        int len = 0; string line, hostKey = null; bool close = parts.Length > 2 && parts[2] == "HTTP/1.0";
                        while (!string.IsNullOrEmpty(line = ReadLine(rs)))
                        {
                            int i = line.IndexOf(':');
                            if (i <= 0) continue;
                            string hn = line.Substring(0, i).Trim(), hv = line.Substring(i + 1).Trim();
                            if (hn.Equals("Content-Length", StringComparison.OrdinalIgnoreCase)) int.TryParse(hv, out len);
                            else if (hn.Equals("X-Host-Key", StringComparison.OrdinalIgnoreCase)) hostKey = hv;
                            else if (hn.Equals("Connection", StringComparison.OrdinalIgnoreCase)) close = hv.Equals("close", StringComparison.OrdinalIgnoreCase);
                        }
                        query.Remove("__hostkey");
                        if (path == "/api/host") query["__hostkey"] = hostKey ?? "";
                        string body = "";
                        if (len > 0)
                        {
                            var buf = new byte[len]; int got = 0;
                            while (got < len) { int k = rs.Read(buf, got, len - got); if (k <= 0) break; got += k; }
                            body = Encoding.UTF8.GetString(buf, 0, got);
                        }

                        int status = 200; string ctype = "application/json; charset=utf-8"; byte[] outb;
                        try { outb = Route(method, path, query, body, ref status, ref ctype); }
                        catch (Exception ex) { L("HATA " + path + ": " + ex); status = 500; ctype = "application/json; charset=utf-8"; outb = J(new JObject { ["error"] = ex.Message }); }
                        var head = "HTTP/1.1 " + status + (status == 200 ? " OK" : " ERR") + "\r\nContent-Type: " + ctype + "\r\nContent-Length: " + outb.Length +
                            "\r\nCache-Control: no-store\r\nConnection: " + (close ? "close" : "keep-alive\r\nKeep-Alive: timeout=15") + "\r\n\r\n";
                        var hb = Encoding.UTF8.GetBytes(head);
                        var all = new byte[hb.Length + outb.Length];
                        Buffer.BlockCopy(hb, 0, all, 0, hb.Length); Buffer.BlockCopy(outb, 0, all, hb.Length, outb.Length);
                        ns.Write(all, 0, all.Length); ns.Flush();
                        if (close) break;
                    }
                    // Nazik kapanış: önce gönderme yönünü kapat, karşı tarafın kapatmasını kısa süre bekle
                    try
                    {
                        c.Client.Shutdown(SocketShutdown.Send);
                        c.ReceiveTimeout = 1000;
                        var junk = new byte[1024];
                        while (ns.Read(junk, 0, junk.Length) > 0) { }
                    }
                    catch { }
                }
            }
            catch (Exception ex) { L("BAGLANTI " + ex.Message); }
        }

        static byte[] J(JToken t) { return Encoding.UTF8.GetBytes(t.ToString(Formatting.None)); }

        static string Mime(string ext)
        {
            switch (ext.ToLowerInvariant())
            {
                case ".html": return "text/html; charset=utf-8";
                case ".js": return "application/javascript; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".svg": return "image/svg+xml";
                case ".jpg": return "image/jpeg";
                case ".png": return "image/png";
                case ".ico": return "image/x-icon";
                default: return "application/octet-stream";
            }
        }

        static byte[] Route(string method, string path, Dictionary<string, string> q, string body, ref int status, ref string ctype)
        {
            if (!path.StartsWith("/api/"))
            {
                if (path == "/") path = "/index.html";
                string full = Path.GetFullPath(Path.Combine(WebDir, path.TrimStart('/').Replace('/', Path.DirectorySeparatorChar)));
                if (!full.StartsWith(Path.GetFullPath(WebDir), StringComparison.OrdinalIgnoreCase) || !File.Exists(full)) full = Path.Combine(WebDir, "index.html");
                ctype = Mime(Path.GetExtension(full));
                return File.ReadAllBytes(full);
            }
            if (path == "/api/data") return J(Data(q));
            if (path == "/api/login") return J(new JObject { ["token"] = "yerel" });
            if (path == "/api/backup") return J(BackupInfo());
            if (path == "/api/update") return J(Updater.Info());
            if (path == "/api/host" && method == "POST" && HostRoute != null && !string.IsNullOrEmpty(HostKey) && q.TryGetValue("__hostkey", out string hk) && hk == HostKey)
                return J(HostRoute(string.IsNullOrEmpty(body) ? new JObject() : JObject.Parse(body)));
            if (path == "/api/save" && method == "POST") return J(Save(string.IsNullOrEmpty(body) ? new JObject() : JObject.Parse(body), ref status));
            status = 404;
            return J(new JObject { ["error"] = "bulunamadı" });
        }

        public static JObject BackupInfo()
        {
            lock (Store.Lock)
                return new JObject
                {
                    ["needed"] = Store.BackupNeeded(),
                    ["yearEndNeeded"] = Store.YearEndNeeded(),
                    ["closingYear"] = Store.Period,
                    ["lastAt"] = Store.State["lastBackupAt"],
                    ["lastPath"] = Store.State["lastBackupPath"],
                    ["month"] = Store.CurrentMonth(),
                    ["dataDir"] = Store.Dir,
                };
        }

        static JObject Data(Dictionary<string, string> q)
        {
            string today = DateTime.Now.ToString("yyyy-MM-dd");
            q.TryGetValue("from", out string from); q.TryGetValue("to", out string to);
            if (string.IsNullOrEmpty(from) || from.Length != 10) from = today.Substring(0, 8) + "01";
            if (string.IsNullOrEmpty(to) || to.Length != 10) to = today;
            string fromX = DateTime.Parse(from).AddDays(-1).ToString("yyyy-MM-dd");
            string toX = DateTime.Parse(to).AddDays(1).ToString("yyyy-MM-dd");
            var logs = new JArray(); string first = null;
            lock (Store.Lock)
            {
                foreach (var kv in Store.Logs)
                {
                    var p = kv.Key.Split('|'); if (p.Length < 2) continue;
                    string t = p[1];
                    if ((int?)kv.Value["d"] == 1) continue;
                    if (first == null || string.CompareOrdinal(t, first) < 0) first = t;
                    if (string.CompareOrdinal(t, fromX) < 0 || string.CompareOrdinal(t, toX + " ") >= 0) continue;
                    var o = new JObject { ["u"] = int.Parse(p[0]), ["t"] = t, ["s"] = kv.Value["s"] ?? "C" };
                    if (!string.IsNullOrEmpty((string)kv.Value["n"])) o["n"] = kv.Value["n"];
                    logs.Add(o);
                }
                var sorted = new JArray(logs.OrderBy(x => (string)x["t"]).ThenBy(x => (int)x["u"]));
                var st = Sync.Status();
                return new JObject
                {
                    ["from"] = from, ["to"] = to, ["today"] = today,
                    ["settings"] = Store.Settings.DeepClone(),
                    ["personnel"] = Store.Personnel.DeepClone(),
                    ["bridge"] = st, ["bridgeKey"] = "", ["pending"] = new JArray(),
                    ["logs"] = sorted,
                    ["firstLog"] = first == null ? null : first.Substring(0, 10),
                    ["serverTime"] = DateTime.UtcNow.ToString("o"),
                    ["app"] = true,
                    ["period"] = Store.Period,
                    ["periods"] = new JArray(Store.Periods()),
                    ["closedPeriods"] = Store.State["closedPeriods"].DeepClone(),
                };
            }
        }

        static JObject Save(JObject b, ref int status)
        {
            string op = (string)b["op"];
            switch (op)
            {
                case "settings":
                    {
                        var s = b["settings"] as JObject ?? new JObject();
                        lock (Store.Lock)
                        {
                            Store.Settings["companyName"] = ((string)s["companyName"] ?? "").Trim();
                            Store.Settings["syncMinutes"] = Math.Max(1, Math.Min(120, (int?)s["syncMinutes"] ?? 5));
                            if (s["rules"] is JObject r) Store.Settings["rules"] = r;
                            if (s["device"] is JObject d) Store.Settings["device"] = d;
                            if (!string.IsNullOrEmpty((string)s["theme"])) Store.Settings["theme"] = (string)s["theme"];
                            Store.SaveSettings();
                        }
                        Sync.Kick();
                        return new JObject { ["ok"] = true };
                    }
                case "personnel":
                    lock (Store.Lock) { Store.Personnel = b["personnel"] as JArray ?? new JArray(); Store.SavePersonnel(); }
                    return new JObject { ["ok"] = true };
                case "addLog":
                    {
                        int u = (int?)b["u"] ?? 0; string t = (string)b["t"] ?? "";
                        if (u <= 0 || t.Length != 19) { status = 400; return new JObject { ["error"] = "Personel ve tarih/saat gerekli." }; }
                        if (Store.IsClosedDate(t)) { status = 400; return new JObject { ["error"] = t.Substring(0, 4) + " dönemi kapatıldı; kapalı dönemde kayıt eklenemez." }; }
                        string k = u + "|" + t;
                        lock (Store.Lock)
                        {
                            if (Store.Logs.TryGetValue(k, out JObject ex))
                            {
                                if ((int?)ex["d"] != 1) { status = 400; return new JObject { ["error"] = "Bu saatte zaten kayıt var." }; }
                                ex["d"] = 0; ex["n"] = (string)b["n"] ?? "";
                            }
                            else Store.Logs[k] = new JObject { ["s"] = "M", ["n"] = (string)b["n"] ?? "" };
                            Store.SaveLogs();
                        }
                        return new JObject { ["ok"] = true };
                    }
                case "deleteLog":
                    {
                        string k = (int?)b["u"] + "|" + (string)b["t"];
                        if (Store.IsClosedDate((string)b["t"])) { status = 400; return new JObject { ["error"] = ((string)b["t"]).Substring(0, 4) + " dönemi kapatıldı; kapalı dönemde kayıt silinemez." }; }
                        lock (Store.Lock)
                        {
                            if (!Store.Logs.TryGetValue(k, out JObject ex)) { status = 404; return new JObject { ["error"] = "Kayıt bulunamadı." }; }
                            if ((string)ex["s"] == "M") Store.Logs.Remove(k); else ex["d"] = 1; // cihazdan tekrar gelmesin
                            Store.SaveLogs();
                        }
                        return new JObject { ["ok"] = true };
                    }
                case "clearLogs":
                    {
                        string from = (string)b["from"] ?? "", to = (string)b["to"] ?? "";
                        if (from.Length != 10 || to.Length != 10 || string.CompareOrdinal(from, to) > 0) { status = 400; return new JObject { ["error"] = "Geçerli bir tarih aralığı seçin." }; }
                        for (int y = int.Parse(from.Substring(0, 4)); y <= int.Parse(to.Substring(0, 4)); y++)
                            if (Store.IsClosed(y)) { status = 400; return new JObject { ["error"] = y + " dönemi kapatıldı; kapalı dönemden kayıt silinemez." }; }
                        int n = 0;
                        lock (Store.Lock)
                        {
                            foreach (var k in Store.Logs.Keys.ToList())
                            {
                                string d = k.Split('|')[1].Substring(0, 10);
                                if (string.CompareOrdinal(d, from) >= 0 && string.CompareOrdinal(d, to) <= 0)
                                {
                                    // cihazdan gelenler cihazda durduğu sürece tekrar eklenmesin diye silindi işaretlenir
                                    if ((string)Store.Logs[k]["s"] == "C") { if ((int?)Store.Logs[k]["d"] != 1) { Store.Logs[k]["d"] = 1; n++; } }
                                    else { Store.Logs.Remove(k); n++; }
                                }
                            }
                            Store.SaveLogs();
                        }
                        return new JObject { ["ok"] = true, ["deleted"] = n };
                    }
                case "command":
                    {
                        // Yerel programda komutlar hemen çalışır; sonuç aynı biçimde döner
                        string id = Guid.NewGuid().ToString("N").Substring(0, 12);
                        var res = new JObject { ["ok"] = true, ["error"] = "", ["data"] = null, ["at"] = DateTime.UtcNow.ToString("o") };
                        try { res["data"] = Commands.Run((string)b["type"], b["data"]); }
                        catch (Exception ex) { res["ok"] = false; res["error"] = ex.Message; }
                        lock (Results) Results[id] = res;
                        return new JObject { ["ok"] = true, ["id"] = id };
                    }
                case "result":
                    {
                        string id = (string)b["id"] ?? "";
                        lock (Results)
                            if (Results.TryGetValue(id, out JObject r)) return new JObject { ["done"] = true, ["result"] = r };
                        return new JObject { ["done"] = false, ["result"] = null };
                    }
            }
            status = 400;
            return new JObject { ["error"] = "bilinmeyen işlem" };
        }
    }

    public static class Commands
    {
        public static JToken Run(string type, JToken data)
        {
            var cfg = Store.DeviceCfg();
            switch (type)
            {
                case "sync": return new JObject { ["added"] = Sync.RunOnce() };
                case "test": return new JObject { ["deviceTime"] = Device.GetTime(cfg), ["pcTime"] = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") };
                case "time": { var before = Device.SetTime(cfg); return new JObject { ["before"] = before, ["now"] = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") }; }
                case "users":
                    return new JArray(Device.ReadUsers(cfg).Select(u => new JObject { ["id"] = u.Id, ["name"] = u.Name, ["enabled"] = u.Enabled }));
                case "clear":
                    Sync.RunOnce(true); // önce her şeyi güvenle al
                    Device.Clear(cfg);
                    return new JObject { ["ok"] = true };
                case "reimport": { var r = Store.ImportImproFiles(); return new JObject { ["total"] = r[0], ["added"] = r[1] }; }
                case "setnames":
                    {
                        var list = new List<KeyValuePair<int, string>>();
                        foreach (var x in (data as JArray) ?? new JArray()) list.Add(new KeyValuePair<int, string>((int)x["id"], ((string)x["name"] ?? "").Trim()));
                        var r = Device.SetNames(cfg, list);
                        return new JObject { ["ok"] = r[0], ["fail"] = r[1] };
                    }
            }
            throw new Exception("Bilinmeyen komut: " + type);
        }
    }
}
