using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;

namespace OzkayaPDKS
{
    // Parmak izi cihazının üretici SDK'sı (SBXPCDLL.dll, 32 bit). Bilgi Aktar V3 ile aynı çağrılar.
    internal static class Sdk
    {
        const string D = "SBXPCDLL.dll";
        [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int Cb(int a, int b);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool SetDllDirectory(string p);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern IntPtr LoadLibraryEx(string p, IntPtr h, int f);
        [DllImport(D, EntryPoint = "_DotNET")] public static extern void DotNet();
        [DllImport(D, EntryPoint = "_SetTranseiveCallback")] public static extern void SetCallback(Cb cb);
        [DllImport(D, EntryPoint = "_ConnectTcpip")] public static extern int ConnectTcpip(int m, ref IntPtr ip, int port, int pw);
        [DllImport(D, EntryPoint = "_Disconnect")] public static extern void Disconnect(int m);
        [DllImport(D, EntryPoint = "_ReadAllGLogData")] public static extern int ReadAllGLogData(int m);
        [DllImport(D, EntryPoint = "_GetAllGLogData")] public static extern int GetAllGLogData(int m, ref int t, ref int u, ref int em, ref int v, ref int y, ref int mo, ref int d, ref int h, ref int mi, ref int s);
        [DllImport(D, EntryPoint = "_EmptyGeneralLogData")] public static extern int EmptyGeneralLogData(int m);
        [DllImport(D, EntryPoint = "_SetDeviceTime")] public static extern int SetDeviceTime(int m);
        [DllImport(D, EntryPoint = "_GetDeviceTime")] public static extern int GetDeviceTime(int m, ref int y, ref int mo, ref int d, ref int h, ref int mi, ref int s, ref int dw);
        [DllImport(D, EntryPoint = "_ReadAllUserID")] public static extern int ReadAllUserID(int m);
        [DllImport(D, EntryPoint = "_GetAllUserID")] public static extern int GetAllUserID(int m, ref int u, ref int em, ref int b, ref int p, ref int en);
        [DllImport(D, EntryPoint = "_GetUserName1")] public static extern int GetUserName1(int m, int u, ref IntPtr name);
        [DllImport(D, EntryPoint = "_SetUserName1")] public static extern int SetUserName1(int m, int u, ref IntPtr name);
        [DllImport(D, EntryPoint = "_EnableDevice")] public static extern int EnableDevice(int m, int on);
        [DllImport(D, EntryPoint = "_GetLastError")] public static extern int GetLastError(int m, ref int e);
    }

    // Cihaz işlemleri: önce sürücüsüz bağlantı (NetDevice). Üretici sürücüsü (SBXPCDLL) yerel koddur ve içindeki
    // bir hata programı yakalanamaz biçimde kapatabiliyordu; artık yalnızca protokol beklenmedik yanıt verirse yedek olarak kullanılır.
    public static class Device
    {
        static T Try<T>(Func<T> net, Func<T> sdk)
        {
            try { return net(); }
            catch (ProtocolException ex)
            {
                try { System.IO.File.AppendAllText(System.IO.Path.Combine(Store.Dir ?? ".", "cihaz.log"), DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " surucusuz baglanti: " + ex.Message + " -> eski surucu" + Environment.NewLine); } catch { }
                return sdk();
            }
        }
        public static List<DevLog> ReadLogs(DeviceConfig c) { return Try(() => NetDevice.ReadLogs(c), () => SdkDevice.ReadLogs(c)); }
        public static List<DevUser> ReadUsers(DeviceConfig c) { return Try(() => NetDevice.ReadUsers(c), () => SdkDevice.ReadUsers(c)); }
        public static string GetTime(DeviceConfig c) { return Try(() => NetDevice.GetTime(c), () => SdkDevice.GetTime(c)); }
        public static string SetTime(DeviceConfig c) { return Try(() => NetDevice.SetTime(c), () => SdkDevice.SetTime(c)); }
        public static void Clear(DeviceConfig c) { Try(() => { NetDevice.Clear(c); return 0; }, () => { SdkDevice.Clear(c); return 0; }); }
        public static int[] SetNames(DeviceConfig c, List<KeyValuePair<int, string>> names) { return Try(() => NetDevice.SetNames(c, names), () => SdkDevice.SetNames(c, names)); }
    }

    public static class SdkDevice
    {
        static readonly object Gate = new object();
        static bool inited;
        static Sdk.Cb keep;
        static int CbImpl(int a, int b) { return 1; }

        static void Init()
        {
            if (inited) return;
            string dir = AppDomain.CurrentDomain.BaseDirectory;
            Sdk.SetDllDirectory(dir);
            Sdk.LoadLibraryEx(Path.Combine(dir, "SBPCCOMM.dll"), IntPtr.Zero, 8);
            if (Sdk.LoadLibraryEx(Path.Combine(dir, "SBXPCDLL.dll"), IntPtr.Zero, 8) == IntPtr.Zero)
                throw new Exception("Cihaz kütüphanesi (SBXPCDLL.dll) yüklenemedi. Windows hata kodu: " + Marshal.GetLastWin32Error());
            Sdk.DotNet();
            keep = CbImpl;
            Sdk.SetCallback(keep);
            inited = true;
        }

        static string Err(int m) { int e = 0; try { Sdk.GetLastError(m, ref e); } catch { } return "(cihaz hata kodu " + e + ")"; }

        static T With<T>(DeviceConfig c, Func<int, T> fn)
        {
            lock (Gate)
            {
                Init();
                int m = c.Machine;
                try { Sdk.Disconnect(m); } catch { }
                IntPtr b = Marshal.StringToBSTR(c.Ip);
                int ok;
                try { ok = Sdk.ConnectTcpip(m, ref b, c.Port, c.Password); } finally { Marshal.FreeBSTR(b); }
                if (ok == 0) throw new Exception("Cihaza bağlanılamadı (" + c.Ip + ":" + c.Port + ") " + Err(m) + ". Cihazın açık ve bu bilgisayarla aynı ağda olduğundan emin olun.");
                try { return fn(m); }
                finally { try { Sdk.Disconnect(m); } catch { } }
            }
        }

        public static List<DevLog> ReadLogs(DeviceConfig c)
        {
            return With(c, m =>
            {
                var list = new List<DevLog>();
                if (Sdk.ReadAllGLogData(m) == 0)
                {
                    int e = 0; Sdk.GetLastError(m, ref e);
                    // Hafızası boş cihaz okuma hatası döner; bunu hata saymıyoruz
                    if (e == 5 || e == 0) return list;
                    throw new Exception("Hareket kayıtları okunamadı (cihaz hata kodu " + e + ")");
                }
                int t = 0, u = 0, em = 0, v = 0, y = 0, mo = 0, d = 0, h = 0, mi = 0, s = 0, g = 0;
                while (Sdk.GetAllGLogData(m, ref t, ref u, ref em, ref v, ref y, ref mo, ref d, ref h, ref mi, ref s) != 0)
                {
                    if (++g > 2000000) break;
                    try { list.Add(new DevLog { U = u, V = v, T = new DateTime(y, mo, d, h, mi, s).ToString("yyyy-MM-dd HH:mm:ss") }); } catch { }
                }
                return list;
            });
        }

        public static List<DevUser> ReadUsers(DeviceConfig c)
        {
            return With(c, m =>
            {
                if (Sdk.ReadAllUserID(m) == 0) throw new Exception("Cihazdaki kişi listesi okunamadı " + Err(m));
                var map = new SortedDictionary<int, DevUser>();
                int u = 0, em = 0, b = 0, p = 0, en = 0, g = 0;
                while (Sdk.GetAllUserID(m, ref u, ref em, ref b, ref p, ref en) != 0)
                {
                    if (++g > 100000) break;
                    if (!map.ContainsKey(u)) map[u] = new DevUser { Id = u, Enabled = en != 0, Name = "" };
                }
                foreach (var du in map.Values)
                {
                    try
                    {
                        IntPtr pn = IntPtr.Zero;
                        if (Sdk.GetUserName1(m, du.Id, ref pn) != 0 && pn != IntPtr.Zero)
                            du.Name = (Marshal.PtrToStringUni(pn) ?? "").Replace("\0", "").Trim();
                    }
                    catch { }
                }
                return new List<DevUser>(map.Values);
            });
        }

        public static string GetTime(DeviceConfig c)
        {
            return With(c, m => TimeOf(m));
        }

        static string TimeOf(int m)
        {
            int y = 0, mo = 0, d = 0, h = 0, mi = 0, s = 0, dw = 0;
            if (Sdk.GetDeviceTime(m, ref y, ref mo, ref d, ref h, ref mi, ref s, ref dw) == 0) return "";
            return string.Format("{0:0000}-{1:00}-{2:00} {3:00}:{4:00}:{5:00}", y, mo, d, h, mi, s);
        }

        public static string SetTime(DeviceConfig c)
        {
            return With(c, m =>
            {
                string before = TimeOf(m);
                if (Sdk.SetDeviceTime(m) == 0) throw new Exception("Cihaz saati ayarlanamadı " + Err(m));
                return before;
            });
        }

        public static void Clear(DeviceConfig c)
        {
            With(c, m => { if (Sdk.EmptyGeneralLogData(m) == 0) throw new Exception("Cihaz hafızası silinemedi " + Err(m)); return 0; });
        }

        public static int[] SetNames(DeviceConfig c, List<KeyValuePair<int, string>> names)
        {
            return With(c, m =>
            {
                int ok = 0, fail = 0;
                try { Sdk.EnableDevice(m, 0); } catch { }
                try
                {
                    foreach (var kv in names)
                    {
                        IntPtr p = Marshal.StringToHGlobalUni(kv.Value);
                        try { if (Sdk.SetUserName1(m, kv.Key, ref p) != 0) ok++; else fail++; }
                        finally { Marshal.FreeHGlobal(p); }
                    }
                }
                finally { try { Sdk.EnableDevice(m, 1); } catch { } }
                return new[] { ok, fail };
            });
        }
    }
}
