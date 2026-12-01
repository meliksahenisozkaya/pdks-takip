using System;
using System.Threading;
using Newtonsoft.Json.Linq;

namespace OzkayaPDKS
{
    // Cihazdan belirli aralıklarla kayıt çeker
    public static class Sync
    {
        static readonly object Gate = new object();
        static readonly AutoResetEvent Wake = new AutoResetEvent(false);
        static string lastSync = "", lastError = "";
        static bool lastOk;
        static int deviceCount, lastAdded;
        public static string Version = typeof(Sync).Assembly.GetName().Version.ToString(3);

        public static void Start()
        {
            var t = new Thread(() =>
            {
                Thread.Sleep(1500);
                while (true)
                {
                    try { RunOnce(); } catch { }
                    try { Store.DailyAutoBackup(); } catch { }
                    int min = 5;
                    try { lock (Store.Lock) min = Math.Max(1, (int?)Store.Settings["syncMinutes"] ?? 5); } catch { }
                    Wake.WaitOne(TimeSpan.FromMinutes(min));
                }
            }) { IsBackground = true };
            t.Start();
        }

        public static void Kick() { Wake.Set(); }

        public static int RunOnce(bool throwOnError = true)
        {
            lock (Gate)
            {
                try
                {
                    var list = Device.ReadLogs(Store.DeviceCfg());
                    deviceCount = list.Count;
                    int n = Store.AddDevice(list);
                    lastAdded = n; lastOk = true; lastError = "";
                    return n;
                }
                catch (Exception ex)
                {
                    lastOk = false; lastError = ex.Message;
                    if (throwOnError) throw;
                    return 0;
                }
                finally { lastSync = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"); }
            }
        }

        public static JObject Status()
        {
            return new JObject
            {
                ["seen"] = DateTime.UtcNow.ToString("o"),
                ["pc"] = Environment.MachineName,
                ["version"] = Version,
                ["lastSync"] = lastSync,
                ["lastOk"] = lastOk,
                ["lastError"] = lastError,
                ["lastAdded"] = lastAdded,
                ["deviceCount"] = deviceCount,
            };
        }
    }
}
