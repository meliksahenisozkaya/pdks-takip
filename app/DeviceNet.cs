using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Sockets;
using System.Text;

// Parmak izi cihazıyla (OPPA1000 / OP-P1100-W) üretici sürücüsü olmadan doğrudan TCP üzerinden konuşur.
// Protokol, Windows sürücüsünün (SBXPCDLL/SBPCCOMM) gerçek cihazla trafiği kaydedilerek çözüldü.
//   Komut (16 bayt):  55 AA | makine | 00 | 79 19 | komut u16 | p1 u32 | p2 u16 | toplam u16
//   Çerçeve:          önek(2) | makine | 00 | içerik | toplam u16   (toplam = önceki baytların toplamı)
//   Uzun veri 1020 baytlık çerçevelere bölünür. Zaman = 2000-01-01'den beri saniye.
// Not: C# 5 uyumlu yazıldı, Windows PowerShell'de de denenebilsin diye.
namespace OzkayaPDKS
{
    public class DevLog { public int U; public string T; public int V; }
    public class DevUser { public int Id; public string Name; public bool Enabled; }
    public class DeviceConfig { public string Ip = "192.168.2.225"; public int Port = 5005; public int Machine = 1; public int Password = 0; }

    public class DeviceLink : IDisposable
    {
        const int Frame = 0x3FC;
        static readonly DateTime Epoch = new DateTime(2000, 1, 1);
        readonly TcpClient tcp; readonly NetworkStream ns; readonly byte mno;
        public int LastResult;

        public DeviceLink(DeviceConfig c)
        {
            mno = (byte)c.Machine;
            tcp = new TcpClient();
            var ar = tcp.BeginConnect(c.Ip, c.Port, null, null);
            if (!ar.AsyncWaitHandle.WaitOne(6000)) { try { tcp.Close(); } catch { } throw new Exception("Cihaza bağlanılamadı (" + c.Ip + ":" + c.Port + "). Cihazın açık ve bu bilgisayarla aynı ağda olduğundan emin olun."); }
            tcp.EndConnect(ar);
            tcp.NoDelay = true; tcp.ReceiveTimeout = 8000; tcp.SendTimeout = 8000;
            ns = tcp.GetStream();
            Command(0x52, 0, 0);
            Command(0x52, (uint)c.Password, 1);
        }

        public void Dispose() { try { ns.Close(); } catch { } try { tcp.Close(); } catch { } }

        static ushort Sum(byte[] b, int off, int len) { int s = 0; for (int i = off; i < off + len; i++) s += b[i]; return (ushort)s; }

        void Write(byte[] b) { ns.Write(b, 0, b.Length); ns.Flush(); }

        byte[] ReadExact(int n)
        {
            var b = new byte[n]; int got = 0;
            while (got < n)
            {
                int k;
                try { k = ns.Read(b, got, n - got); }
                catch (IOException) { throw new Exception("Cihaz yanıt vermedi (zaman aşımı)."); }
                if (k <= 0) throw new Exception("Cihaz bağlantıyı kapattı.");
                got += k;
            }
            return b;
        }

        // Bir çerçeve okur ve içeriğini döndürür; öneki ve toplamı denetler.
        byte[] ReadFrame(int payload, out ushort prefix)
        {
            var b = ReadExact(4 + payload + 2);
            prefix = (ushort)(b[0] << 8 | b[1]);
            if (prefix != 0x55AA && prefix != 0xAA55 && prefix != 0x5AA5 && prefix != 0xA55A) throw new ProtocolException("Cihazdan beklenmeyen yanıt (önek " + prefix.ToString("X4") + ").");
            ushort want = (ushort)(b[b.Length - 2] | b[b.Length - 1] << 8);
            if (Sum(b, 0, b.Length - 2) != want) throw new ProtocolException("Cihaz yanıtı bozuk geldi (toplam tutmadı).");
            var p = new byte[payload]; Buffer.BlockCopy(b, 4, p, 0, payload); return p;
        }
        byte[] ReadFrame(int payload) { ushort x; return ReadFrame(payload, out x); }

        void SendFrame(byte[] payload)
        {
            var b = new byte[4 + payload.Length + 2];
            b[0] = 0x5A; b[1] = 0xA5; b[2] = mno; b[3] = 0;
            Buffer.BlockCopy(payload, 0, b, 4, payload.Length);
            ushort s = Sum(b, 0, b.Length - 2); b[b.Length - 2] = (byte)s; b[b.Length - 1] = (byte)(s >> 8);
            Write(b);
        }

        void SendCommandOnly(ushort cmd, uint p1, ushort p2)
        {
            var b = new byte[16];
            b[0] = 0x55; b[1] = 0xAA; b[2] = mno; b[3] = 0; b[4] = 0x79; b[5] = 0x19;
            b[6] = (byte)cmd; b[7] = (byte)(cmd >> 8);
            b[8] = (byte)p1; b[9] = (byte)(p1 >> 8); b[10] = (byte)(p1 >> 16); b[11] = (byte)(p1 >> 24);
            b[12] = (byte)p2; b[13] = (byte)(p2 >> 8);
            ushort s = Sum(b, 0, 14); b[14] = (byte)s; b[15] = (byte)(s >> 8);
            Write(b);
            var ack = ReadFrame(2);
            if (ack[0] != 1) throw new Exception("Cihaz komutu kabul etmedi (komut " + cmd.ToString("X") + ").");
        }

        // Sonuç çerçevesi: u16 0, u16 durum (1 = tamam), u32 değer
        uint Result()
        {
            var r = ReadFrame(8);
            int st = r[2] | r[3] << 8;
            uint v = BitConverter.ToUInt32(r, 4);
            LastResult = st;
            if (st != 1) throw new DeviceError(st, v);
            return v;
        }

        uint Command(ushort cmd, uint p1, ushort p2) { SendCommandOnly(cmd, p1, p2); return Result(); }

        // Uzun veri: önce isteğe bağlı A55A başlık çerçevesi, sonra en çok 1020 baytlık 5AA5 çerçeveleri
        byte[] ReadBulk(int total)
        {
            var ms = new MemoryStream(total);
            int blockLeft = -1;
            while (ms.Length < total)
            {
                var head = ReadExact(2);
                ushort prefix = (ushort)(head[0] << 8 | head[1]);
                if (prefix == 0xA55A)
                {
                    var rest = ReadExact(2 + 8 + 2);
                    var whole = new byte[14]; Buffer.BlockCopy(head, 0, whole, 0, 2); Buffer.BlockCopy(rest, 0, whole, 2, 12);
                    if (Sum(whole, 0, 12) != (ushort)(whole[12] | whole[13] << 8)) throw new ProtocolException("Cihaz yanıtı bozuk geldi (blok başlığı).");
                    continue; // blok başlığı (kayıt sayısı, başlangıç); içerik uzunluğu toplamdan biliniyor
                }
                if (prefix != 0x5AA5) throw new ProtocolException("Cihazdan beklenmeyen veri (önek " + prefix.ToString("X4") + ").");
                int left = total - (int)ms.Length;
                if (blockLeft > 0 && blockLeft < left) left = blockLeft;
                int n = Math.Min(Frame, left);
                var body = ReadExact(2 + n + 2);
                var f = new byte[4 + n + 2]; Buffer.BlockCopy(head, 0, f, 0, 2); Buffer.BlockCopy(body, 0, f, 2, body.Length);
                if (Sum(f, 0, f.Length - 2) != (ushort)(f[f.Length - 2] | f[f.Length - 1] << 8)) throw new ProtocolException("Cihaz verisi bozuk geldi (toplam tutmadı).");
                ms.Write(f, 4, n);
            }
            return ms.ToArray();
        }

        static string TimeStr(uint sec) { return Epoch.AddSeconds(sec).ToString("yyyy-MM-dd HH:mm:ss"); }

        public void Enable(bool on) { Command(on ? (ushort)0x10C : (ushort)0x10B, 0, 0); }

        public string GetTime()
        {
            SendCommandOnly(0x10E, 4, 0);
            var d = ReadFrame(4);
            Result();
            return TimeStr(BitConverter.ToUInt32(d, 0));
        }

        public void SetTime(DateTime t)
        {
            SendCommandOnly(0x10F, 4, 0);
            SendFrame(BitConverter.GetBytes((uint)(t - Epoch).TotalSeconds));
            Result();
        }

        public void ClearLogs() { Command(0x118, 0, 0); }

        public List<DevLog> ReadLogs()
        {
            var list = new List<DevLog>();
            uint n;
            try { n = Command(0x107, 0, 0); } catch (DeviceError) { return list; } // boş hafıza hata döner
            if (n == 0) return list;
            SendCommandOnly(0x107, n, 1);
            SendFrame(BitConverter.GetBytes((uint)1));
            uint m = Result();
            var data = ReadBulk((int)m * 12);
            SendFrame(BitConverter.GetBytes(m));
            try { Result(); } catch (DeviceError) { }
            for (int i = 0; i + 12 <= data.Length; i += 12)
            {
                uint t = BitConverter.ToUInt32(data, i), u = BitConverter.ToUInt32(data, i + 4), fl = BitConverter.ToUInt32(data, i + 8);
                list.Add(new DevLog { U = (int)u, T = TimeStr(t), V = (fl & 0xFF) == 0x20 ? 3 : (int)(fl & 0xFF) });
            }
            return list;
        }

        public List<DevUser> ReadUsers()
        {
            var map = new SortedDictionary<int, DevUser>();
            uint n = Command(0x112, 0, 0);
            if (n == 0) return new List<DevUser>();
            uint m = Command(0x112, n, 1);
            var data = ReadBulk((int)m * 8);
            for (int i = 0; i + 8 <= data.Length; i += 8)
            {
                int id = (int)BitConverter.ToUInt32(data, i);
                if (!map.ContainsKey(id)) map[id] = new DevUser { Id = id, Enabled = data[i + 4] != 0, Name = "" };
            }
            foreach (var du in map.Values)
            {
                try { du.Name = GetName(du.Id); } catch (DeviceError) { }
            }
            return new List<DevUser>(map.Values);
        }

        public string GetName(int id)
        {
            SendCommandOnly(0x11A, (uint)id, 0);
            var r = ReadFrame(8);
            int st = r[2] | r[3] << 8;
            if (st != 1) throw new DeviceError(st, BitConverter.ToUInt32(r, 4));
            var d = ReadFrame(48);
            return Encoding.Unicode.GetString(d).Replace("\0", "").Trim();
        }

        public void SetName(int id, string name)
        {
            SendCommandOnly(0x11B, (uint)id, 0);
            var p = new byte[48];
            var nb = Encoding.Unicode.GetBytes((name ?? "").Length > 24 ? name.Substring(0, 24) : (name ?? ""));
            Buffer.BlockCopy(nb, 0, p, 0, Math.Min(nb.Length, 48));
            SendFrame(p);
            Result();
        }
    }

    public class ProtocolException : Exception { public ProtocolException(string m) : base(m) { } }

    public class DeviceError : Exception
    {
        public int Status; public uint Value;
        public DeviceError(int st, uint v) : base("Cihaz işlemi reddetti (durum " + st + ", kod " + v + ")") { Status = st; Value = v; }
    }

    // Sürücüsüz cihaz işlemleri (Windows'ta ana yol, Mac'te tek yol)
    public static class NetDevice
    {
        static readonly object Gate = new object();

        static T With<T>(DeviceConfig c, Func<DeviceLink, T> fn)
        {
            lock (Gate)
            {
                using (var d = new DeviceLink(c)) return fn(d);
            }
        }

        public static List<DevLog> ReadLogs(DeviceConfig c) { return With(c, d => d.ReadLogs()); }
        public static List<DevUser> ReadUsers(DeviceConfig c) { return With(c, d => d.ReadUsers()); }
        public static string GetTime(DeviceConfig c) { return With(c, d => d.GetTime()); }
        public static string SetTime(DeviceConfig c) { return With(c, d => { string before = d.GetTime(); d.SetTime(DateTime.Now); return before; }); }
        public static void Clear(DeviceConfig c) { With(c, d => { d.ClearLogs(); return 0; }); }

        public static int[] SetNames(DeviceConfig c, List<KeyValuePair<int, string>> names)
        {
            return With(c, d =>
            {
                int ok = 0, fail = 0;
                try { d.Enable(false); } catch { }
                try
                {
                    foreach (var kv in names)
                    {
                        try { d.SetName(kv.Key, kv.Value); ok++; } catch (DeviceError) { fail++; }
                    }
                }
                finally { try { d.Enable(true); } catch { } }
                return new[] { ok, fail };
            });
        }
    }
}
