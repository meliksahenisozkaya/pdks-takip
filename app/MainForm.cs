using System;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Newtonsoft.Json.Linq;

namespace OzkayaPDKS
{
    public class MainForm : Form
    {
        readonly WebView2 web = new WebView2();
        [System.Runtime.InteropServices.DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int val, int size);

        public MainForm()
        {
            Text = "Özkaya Personel Takip";
            try { Icon = new Icon(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app.ico")); } catch { }
            Width = 1320; Height = 860; MinimumSize = new Size(900, 600);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(20, 21, 23);
            web.Dock = DockStyle.Fill;
            web.DefaultBackgroundColor = Color.FromArgb(20, 21, 23);
            Controls.Add(web);

            // İkinci kez açılmaya çalışılırsa bu pencere öne gelir
            var t = new Thread(() => { while (true) { Program.ShowSignal.WaitOne(); try { BeginInvoke((Action)ShowMain); } catch { } } }) { IsBackground = true };
            t.Start();

            Load += async (s, e) => await InitWeb();
            HandleCreated += (s, e) => SetCaption(Color.FromArgb(15, 16, 17));
        }

        // Pencerenin üst çubuğunu temaya uygun koyu renge boyar (Windows 11; Windows 10'da koyu mod)
        void SetCaption(Color c)
        {
            try
            {
                int on = 1; DwmSetWindowAttribute(Handle, 20, ref on, 4);
                int col = c.R | (c.G << 8) | (c.B << 16); DwmSetWindowAttribute(Handle, 35, ref col, 4);
                int txt = 0xF0F0F0; DwmSetWindowAttribute(Handle, 36, ref txt, 4);
            }
            catch { }
        }

        void ShowMain()
        {
            Show(); if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate(); BringToFront();
        }

        void ExitApp() { Application.Exit(); }

        async Task InitWeb()
        {
            try
            {
                var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.DataDir, "webview"));
                await web.EnsureCoreWebView2Async(env);
                var c = web.CoreWebView2;
                c.Settings.AreDevToolsEnabled = false;
                c.Settings.IsStatusBarEnabled = false;
                c.Settings.AreDefaultContextMenusEnabled = false;
                c.WebMessageReceived += OnMessage;
                c.NewWindowRequested += (s, e) => { e.Handled = true; };
                c.Navigate("http://127.0.0.1:" + Server.Port + "/#today");
            }
            catch (Exception ex)
            {
                MessageBox.Show("Görüntüleme bileşeni (Microsoft Edge WebView2) başlatılamadı:\n\n" + ex.Message +
                    "\n\nWindows Update'i çalıştırın veya Microsoft'tan 'WebView2 Runtime' kurun.", Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        void Reply(JObject o) { try { web.CoreWebView2.PostWebMessageAsJson(o.ToString(Newtonsoft.Json.Formatting.None)); } catch { } }

        // Arayüzden gelen istekler: yedek al / yedekten dön / klasörü aç
        void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            JObject m;
            try { m = JObject.Parse(e.WebMessageAsJson); } catch { return; }
            string type = (string)m["type"];
            if (type == "backup")
            {
                bool yearly = (string)m["kind"] == "year";
                int year = Store.Period;
                using (var d = new SaveFileDialog
                {
                    Title = yearly ? year + " dönemi yıllık yedeğini kaydet (USB bellek veya başka bir disk önerilir)" : "Yedeği kaydet (USB bellek veya başka bir disk önerilir)",
                    Filter = "Özkaya PDKS yedeği (*.zip)|*.zip",
                    FileName = yearly ? "Ozkaya-PDKS-" + year + "-Donem-Yedegi.zip" : "Ozkaya-PDKS-Yedek-" + DateTime.Now.ToString("yyyy-MM-dd") + ".zip",
                    OverwritePrompt = true,
                })
                {
                    if (d.ShowDialog(this) != DialogResult.OK) { Reply(new JObject { ["type"] = "backup", ["ok"] = false, ["cancel"] = true }); return; }
                    try
                    {
                        Store.WriteBackup(d.FileName, yearly ? year : 0);
                        if (yearly) Store.CloseYear();
                        lock (Store.Lock)
                        {
                            Store.State["lastBackupMonth"] = Store.CurrentMonth();
                            Store.State["lastBackupAt"] = DateTime.Now.ToString("yyyy-MM-dd HH:mm");
                            Store.State["lastBackupPath"] = d.FileName;
                            Store.SaveState();
                        }
                        Reply(new JObject { ["type"] = "backup", ["ok"] = true, ["path"] = d.FileName, ["closed"] = yearly ? year : 0 });
                    }
                    catch (Exception ex) { Reply(new JObject { ["type"] = "backup", ["ok"] = false, ["error"] = ex.Message }); }
                }
            }
            else if (type == "restore")
            {
                using (var d = new OpenFileDialog { Title = "Geri yüklenecek yedeği seçin", Filter = "Özkaya PDKS yedeği (*.zip)|*.zip" })
                {
                    if (d.ShowDialog(this) != DialogResult.OK) { Reply(new JObject { ["type"] = "restore", ["ok"] = false, ["cancel"] = true }); return; }
                    try { Store.RestoreBackup(d.FileName); Reply(new JObject { ["type"] = "restore", ["ok"] = true }); }
                    catch (Exception ex) { Reply(new JObject { ["type"] = "restore", ["ok"] = false, ["error"] = ex.Message }); }
                }
            }
            else if (type == "update")
            {
                var form = this;
                System.Threading.Tasks.Task.Run(() =>
                {
                    try
                    {
                        Updater.DownloadAndRun();
                        form.BeginInvoke((Action)(() => { Reply(new JObject { ["type"] = "update", ["ok"] = true }); ExitApp(); }));
                    }
                    catch (Exception ex) { form.BeginInvoke((Action)(() => Reply(new JObject { ["type"] = "update", ["ok"] = false, ["error"] = ex.Message }))); }
                });
            }
            else if (type == "theme")
            {
                try { var c = ColorTranslator.FromHtml((string)m["caption"] ?? "#0f1011"); SetCaption(c); BackColor = c; } catch { }
            }
            else if (type == "openData")
            {
                try { System.Diagnostics.Process.Start("explorer.exe", "\"" + Store.Dir + "\""); } catch { }
            }
        }
    }
}
