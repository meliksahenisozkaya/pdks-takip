# PDKS Köprü - parmak izi cihazı ile web sitesi arasında veri taşır.
# Penceresi yoktur; arka planda çalışır. Ayarlar: ayar.json
$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Version = '1.2.0'

# Cihaz DLL'i 32 bit: 64 bit PowerShell'de açıldıysa 32 bit ile yeniden başlat
if ([IntPtr]::Size -ne 4) {
    $ps32 = Join-Path $env:SystemRoot 'SysWOW64\WindowsPowerShell\v1.0\powershell.exe'
    & $ps32 -NoProfile -ExecutionPolicy Bypass -File $MyInvocation.MyCommand.Path @args
    exit $LASTEXITCODE
}

$LogFile = Join-Path $Here 'kopru.log'
function Log($msg) {
    $line = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $msg
    try {
        if ((Test-Path $LogFile) -and (Get-Item $LogFile).Length -gt 2MB) { Move-Item $LogFile ($LogFile + '.eski') -Force }
        Add-Content -Path $LogFile -Value $line -Encoding UTF8
    } catch {}
    if ($script:Console) { Write-Host $line }
}
$script:Console = $args -contains '-goster'
$TestOnce = $args -contains '-test'

# Tek kopya çalışsın
$created = $false
$mutex = New-Object System.Threading.Mutex($true, 'PdksKopruTekKopya', [ref]$created)
if (-not $created -and -not $TestOnce) { exit 0 }

# --- Ayarlar ---
$CfgFile = Join-Path $Here 'ayar.json'
if (-not (Test-Path $CfgFile)) { Log 'ayar.json bulunamadı'; exit 1 }
$Cfg = Get-Content $CfgFile -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($k in @('site','anahtar','cihazIp')) { if (-not $Cfg.$k) { Log "ayar.json içinde '$k' boş"; exit 1 } }
$Site = $Cfg.site.TrimEnd('/')
$StateFile = Join-Path $Here 'durum.json'
$State = @{ lastMax = ''; imported = $false }
if (Test-Path $StateFile) {
    try { $o = Get-Content $StateFile -Raw | ConvertFrom-Json; $State.lastMax = [string]$o.lastMax; $State.imported = [bool]$o.imported } catch {}
}
function SaveState { ($State | ConvertTo-Json) | Set-Content -Path $StateFile -Encoding UTF8 }

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# --- Cihaz SDK (SBXPCDLL.dll) ---
$cs = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class PdksDev {
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool SetDllDirectory(string p);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr LoadLibraryEx(string p, IntPtr h, int f);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int Cb(int a, int b);
    const string D = "SBXPCDLL.dll";
    [DllImport(D, EntryPoint="_DotNET")] static extern void DotNet();
    [DllImport(D, EntryPoint="_SetTranseiveCallback")] static extern void SetCallback(Cb cb);
    [DllImport(D, EntryPoint="_ConnectTcpip")] static extern int ConnectTcpip(int m, ref IntPtr ip, int port, int pw);
    [DllImport(D, EntryPoint="_Disconnect")] static extern void Disconnect(int m);
    [DllImport(D, EntryPoint="_ReadAllGLogData")] static extern int ReadAllGLogData(int m);
    [DllImport(D, EntryPoint="_GetAllGLogData")] static extern int GetAllGLogData(int m, ref int t, ref int u, ref int em, ref int v, ref int y, ref int mo, ref int d, ref int h, ref int mi, ref int s);
    [DllImport(D, EntryPoint="_EmptyGeneralLogData")] static extern int EmptyGeneralLogData(int m);
    [DllImport(D, EntryPoint="_SetDeviceTime")] static extern int SetDeviceTime(int m);
    [DllImport(D, EntryPoint="_GetDeviceTime")] static extern int GetDeviceTime(int m, ref int y, ref int mo, ref int d, ref int h, ref int mi, ref int s, ref int dw);
    [DllImport(D, EntryPoint="_ReadAllUserID")] static extern int ReadAllUserID(int m);
    [DllImport(D, EntryPoint="_GetAllUserID")] static extern int GetAllUserID(int m, ref int u, ref int em, ref int b, ref int p, ref int en);
    [DllImport(D, EntryPoint="_GetUserName1")] static extern int GetUserName1(int m, int u, ref IntPtr name);
    [DllImport(D, EntryPoint="_GetLastError")] static extern int GetLastError(int m, ref int e);
    [DllImport(D, EntryPoint="_SetUserName1")] static extern int SetUserName1(int m, int u, ref IntPtr name);
    [DllImport(D, EntryPoint="_EnableDevice")] static extern int EnableDevice(int m, int on);

    static Cb keep; static bool inited;
    static int CbImpl(int a, int b) { return 1; }

    public static void Init(string dir) {
        if (inited) return;
        SetDllDirectory(dir);
        LoadLibraryEx(System.IO.Path.Combine(dir, "SBPCCOMM.dll"), IntPtr.Zero, 8);
        if (LoadLibraryEx(System.IO.Path.Combine(dir, D), IntPtr.Zero, 8) == IntPtr.Zero)
            throw new Exception("SBXPCDLL.dll yüklenemedi (Windows hata " + Marshal.GetLastWin32Error() + ")");
        DotNet();
        keep = new Cb(CbImpl);
        SetCallback(keep);
        inited = true;
    }
    static string Err(int m) { int e = 0; try { GetLastError(m, ref e); } catch {} return "(SDK hata kodu: " + e + ")"; }

    public static void Connect(int m, string ip, int port, int pw) {
        try { Disconnect(m); } catch {}
        IntPtr b = Marshal.StringToBSTR(ip);
        int ok;
        try { ok = ConnectTcpip(m, ref b, port, pw); } finally { Marshal.FreeBSTR(b); }
        if (ok == 0) throw new Exception("Cihaza bağlanılamadı " + ip + ":" + port + " " + Err(m));
    }
    public static void Close(int m) { try { Disconnect(m); } catch {} }

    // "personelNo|yyyy-MM-dd HH:mm:ss|dogrulama"
    public static string[] ReadLogs(int m) {
        var list = new List<string>();
        if (ReadAllGLogData(m) == 0) {
            int e = 0; GetLastError(m, ref e);
            throw new Exception("Hareket kayıtları okunamadı (cihaz boş olabilir) (SDK hata kodu: " + e + ")");
        }
        int t=0,u=0,em=0,v=0,y=0,mo=0,d=0,h=0,mi=0,s=0, g=0;
        while (GetAllGLogData(m, ref t, ref u, ref em, ref v, ref y, ref mo, ref d, ref h, ref mi, ref s) != 0) {
            if (++g > 2000000) break;
            try { var dt = new DateTime(y, mo, d, h, mi, s); list.Add(u + "|" + dt.ToString("yyyy-MM-dd HH:mm:ss") + "|" + v); } catch {}
        }
        return list.ToArray();
    }
    public static string[] ReadUsers(int m) {
        if (ReadAllUserID(m) == 0) throw new Exception("Kişi listesi okunamadı " + Err(m));
        var ids = new List<int>(); var en = new Dictionary<int,int>();
        int u=0,em=0,b=0,p=0,e=0,g=0;
        while (GetAllUserID(m, ref u, ref em, ref b, ref p, ref e) != 0) {
            if (++g > 100000) break;
            if (!en.ContainsKey(u)) { ids.Add(u); en[u] = e; }
        }
        ids.Sort();
        var res = new List<string>();
        foreach (var id in ids) {
            string n = "";
            try { IntPtr pn = IntPtr.Zero; if (GetUserName1(m, id, ref pn) != 0 && pn != IntPtr.Zero) n = (Marshal.PtrToStringUni(pn) ?? "").Replace("\0","").Replace("|"," ").Trim(); } catch {}
            res.Add(id + "|" + n + "|" + en[id]);
        }
        return res.ToArray();
    }
    public static string GetTime(int m) {
        int y=0,mo=0,d=0,h=0,mi=0,s=0,dw=0;
        if (GetDeviceTime(m, ref y, ref mo, ref d, ref h, ref mi, ref s, ref dw) == 0) return "";
        return string.Format("{0:0000}-{1:00}-{2:00} {3:00}:{4:00}:{5:00}", y, mo, d, h, mi, s);
    }
    public static void SetTime(int m) { if (SetDeviceTime(m) == 0) throw new Exception("Cihaz saati ayarlanamadı " + Err(m)); }
    public static bool SetName(int m, int u, string name) {
        IntPtr p = Marshal.StringToHGlobalUni(name);
        try { return SetUserName1(m, u, ref p) != 0; } finally { Marshal.FreeHGlobal(p); }
    }
    public static void Lock(int m, bool locked) { try { EnableDevice(m, locked ? 0 : 1); } catch {} }
    public static void Clear(int m) { if (EmptyGeneralLogData(m) == 0) throw new Exception("Cihaz hafızası silinemedi " + Err(m)); }
}
'@
Add-Type -TypeDefinition $cs -Language CSharp
[PdksDev]::Init($Here)

$M = [int]($(if ($Cfg.makineNo) { $Cfg.makineNo } else { 1 }))
$Port = [int]($(if ($Cfg.cihazPort) { $Cfg.cihazPort } else { 5005 }))
$Pw = [int]($(if ($Cfg.cihazSifre) { $Cfg.cihazSifre } else { 0 }))

function WithDevice([scriptblock]$fn) {
    [PdksDev]::Connect($M, [string]$Cfg.cihazIp, $Port, $Pw)
    try { & $fn } finally { [PdksDev]::Close($M) }
}

# --- Site ile konuşma ---
function Api($obj) {
    $json = ConvertTo-Json -InputObject $obj -Depth 6 -Compress
    $bytes = [Text.Encoding]::UTF8.GetBytes($json)
    $r = Invoke-WebRequest -Uri ($Site + '/api/bridge') -Method Post -Body $bytes -ContentType 'application/json; charset=utf-8' `
        -Headers @{ 'x-bridge-key' = [string]$Cfg.anahtar } -UseBasicParsing -TimeoutSec 60
    $txt = [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray())
    return ($txt | ConvertFrom-Json)
}

function PushLogs($recs) {
    $total = 0
    for ($i = 0; $i -lt $recs.Count; $i += 1500) {
        $chunk = @($recs[$i..([Math]::Min($i + 1499, $recs.Count - 1))])
        $res = Api @{ op = 'push'; logs = $chunk }
        $total += [int]$res.added
    }
    return $total
}

# Eski impro / Bilgi Aktar dosyalarındaki geçmiş kayıtlar
function OldRecords {
    $files = @()
    foreach ($d in @('C:\impro\Bilgi Aktar V3.0', 'C:\impro\Bilgi Aktar V3.0\Backup', 'C:\impro\Bilgi Aktar', 'C:\impro\Bilgi Aktar\Backup', 'C:\impro\Bilgi Aktar V2.0')) {
        if (Test-Path $d) { $files += Get-ChildItem $d -Filter *.txt -File -ErrorAction SilentlyContinue }
    }
    if (Test-Path 'C:\impro\www.improzaman.com\Temp') { $files += Get-ChildItem 'C:\impro\www.improzaman.com\Temp' -Filter *.Tnf -File -ErrorAction SilentlyContinue }
    $seen = @{}; $out = New-Object System.Collections.ArrayList
    $fmts = [string[]]@('yyyy/MM/dd HH:mm:ss', 'yyyy-MM-dd HH:mm:ss', 'dd.MM.yyyy HH:mm:ss', 'dd/MM/yyyy HH:mm:ss')
    foreach ($f in $files) {
        foreach ($line in [IO.File]::ReadAllLines($f.FullName, [Text.Encoding]::Default)) {
            $p = $line.Trim() -split '[,;\t]'
            if ($p.Count -lt 5) { continue }
            $u = 0; if (-not [int]::TryParse($p[1].Trim(), [ref]$u) -or $u -le 0) { continue }
            $dt = [datetime]::MinValue
            if (-not [datetime]::TryParseExact(($p[3].Trim() + ' ' + $p[4].Trim()), $fmts, [Globalization.CultureInfo]::InvariantCulture, 'None', [ref]$dt)) { continue }
            $t = $dt.ToString('yyyy-MM-dd HH:mm:ss')
            $k = "$u|$t"
            if ($seen.ContainsKey($k)) { continue }
            $seen[$k] = 1
            $v = 0; [void][int]::TryParse($p[2].Trim(), [ref]$v)
            [void]$out.Add(@{ u = $u; t = $t; v = $v; s = 'I' })
        }
    }
    return ,$out
}

$script:Status = @{ version = $Version; pc = $env:COMPUTERNAME; lastSync = ''; lastOk = $false; lastError = ''; lastAdded = 0; deviceCount = 0; deviceTime = '' }

function DoSync {
    try {
        $lines = @(WithDevice { [PdksDev]::ReadLogs($M) })
        $all = New-Object System.Collections.ArrayList
        $max = $State.lastMax
        foreach ($l in $lines) {
            $p = $l.Split('|')
            if ($p[1] -gt $max) { $max = $p[1] }
            # Sadece son gönderilenden yeni kayıtlar (bulut komut sayısı az olsun)
            if ($State.lastMax -and $p[1] -le $State.lastMax) { continue }
            [void]$all.Add(@{ u = [int]$p[0]; t = $p[1]; v = [int]$p[2] })
        }
        $added = 0
        if (-not $State.imported) {
            $old = OldRecords
            if ($old.Count -gt 0) { $added += PushLogs $old; Log ("Eski impro kayıtları aktarıldı: " + $old.Count) }
            $State.imported = $true
        }
        if ($all.Count -gt 0) { $added += PushLogs $all }
        $State.lastMax = $max; SaveState
        $script:Status.lastOk = $true; $script:Status.lastError = ''; $script:Status.lastAdded = $added
        $script:Status.deviceCount = $lines.Count
        if ($added -gt 0) { Log "Senkron: cihazda $($lines.Count) kayıt, $added yeni kayıt gönderildi" }
        return $added
    } catch {
        $script:Status.lastOk = $false; $script:Status.lastError = $_.Exception.Message
        Log ("HATA senkron: " + $_.Exception.Message)
        throw
    } finally {
        $script:Status.lastSync = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
    }
}

function RunCommand($c) {
    $res = @{ op = 'result'; id = $c.id; ok = $true; error = ''; data = $null }
    try {
        switch ($c.type) {
            'sync'  { $res.data = @{ added = (DoSync) } }
            'test'  { $res.data = @{ deviceTime = (WithDevice { [PdksDev]::GetTime($M) }); pcTime = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') } }
            'time'  { $before = WithDevice { $b = [PdksDev]::GetTime($M); [PdksDev]::SetTime($M); $b }; $res.data = @{ before = $before; now = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') } }
            'users' {
                $arr = @(WithDevice { [PdksDev]::ReadUsers($M) }) | ForEach-Object { $p = $_.Split('|'); @{ id = [int]$p[0]; name = $p[1]; enabled = ($p[2] -ne '0') } }
                $res.data = @($arr)
            }
            'clear' {
                # Önce her şeyi güvenle gönder, sonra sil
                [void](DoSync)
                WithDevice { [PdksDev]::Clear($M) }
                $State.lastMax = ''; SaveState
                Log 'Cihaz hafızası temizlendi'
            }
            'setnames' {
                $script:okN = 0; $script:failN = 0
                WithDevice {
                    [PdksDev]::Lock($M, $true)
                    try { foreach ($x in @($c.data)) { if ([PdksDev]::SetName($M, [int]$x.id, [string]$x.name)) { $script:okN++ } else { $script:failN++ } } }
                    finally { [PdksDev]::Lock($M, $false) }
                }
                $res.data = @{ ok = $script:okN; fail = $script:failN }
                Log "İsimler cihaza yazıldı: $($script:okN) başarılı, $($script:failN) hatalı"
            }
            'reimport' { $old = OldRecords; $res.data = @{ added = (PushLogs $old); total = $old.Count } }
            default { throw "Bilinmeyen komut: $($c.type)" }
        }
    } catch { $res.ok = $false; $res.error = $_.Exception.Message }
    try { [void](Api $res) } catch { Log ("Sonuç gönderilemedi: " + $_.Exception.Message) }
}

if ($TestOnce) {
    Log "Test: cihaz $($Cfg.cihazIp):$Port"
    $t = WithDevice { [PdksDev]::GetTime($M) }
    Log "Cihaz saati: $t"
    $n = DoSync
    Log "Gönderilen yeni kayıt: $n"
    exit 0
}

Log "Köprü başladı (sürüm $Version) - site: $Site"
$syncMinutes = 5
$nextSync = Get-Date
$pollN = 0
while ($true) {
    $sendStatus = ($pollN % 4 -eq 0)
    if ((Get-Date) -ge $nextSync) {
        try { [void](DoSync) } catch {}
        $nextSync = (Get-Date).AddMinutes($syncMinutes)
        $sendStatus = $true
    }
    try {
        $req = @{ op = 'poll' }
        if ($sendStatus) { $req.status = $script:Status }
        $r = Api $req
        if ($r.syncMinutes) { $syncMinutes = [Math]::Max(1, [int]$r.syncMinutes) }
        $had = $false
        foreach ($c in @($r.commands)) { if ($c -and $c.id) { Log "Komut: $($c.type)"; RunCommand $c; $had = $true } }
        if ($had) { $pollN = -1 }  # komuttan sonra durumu hemen bildir
    } catch { Log ("Siteye ulaşılamadı: " + $_.Exception.Message) }
    $pollN++
    Start-Sleep -Seconds 30
}
