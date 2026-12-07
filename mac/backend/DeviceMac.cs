using System.Collections.Generic;

namespace OzkayaPDKS
{
    // Mac: üretici sürücüsü yok, yalnızca sürücüsüz bağlantı
    public static class Device
    {
        public static List<DevLog> ReadLogs(DeviceConfig c) { return NetDevice.ReadLogs(c); }
        public static List<DevUser> ReadUsers(DeviceConfig c) { return NetDevice.ReadUsers(c); }
        public static string GetTime(DeviceConfig c) { return NetDevice.GetTime(c); }
        public static string SetTime(DeviceConfig c) { return NetDevice.SetTime(c); }
        public static void Clear(DeviceConfig c) { NetDevice.Clear(c); }
        public static int[] SetNames(DeviceConfig c, List<KeyValuePair<int, string>> names) { return NetDevice.SetNames(c, names); }
    }
}
