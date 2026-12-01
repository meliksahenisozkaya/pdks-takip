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
        readonly NotifyIcon tray = new NotifyIcon();
        bool exiting;
        readonly bool startHidden;

        public MainForm(bool hidden)
        {
            startHidden = hidden;
            Text = "Özkaya Personel Takip";
            try { Icon = new Icon(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app.ico")); } catch { }
            Width = 1320; Height = 860; MinimumSize = new Size(900, 600);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(23, 13, 12);
            web.Dock = DockStyle.Fill;
            web.DefaultBackgroundColor = Color.FromArgb(23, 13, 12);
            Controls.Add(web);

            tray.Icon = Icon; tray.Text = "Özkaya Personel Takip"; tray.Visible = true;
            var menu = new ContextMenuStrip();
            menu.Items.Add("Aç", null, (s, e) => ShowMain());
            menu.Items.Add("Cihazdan şimdi çek", null, (s, e) => Task.Run(() => { try { Sync.RunOnce(); } catch { } }));
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Programı kapat", null, (s, e) => ExitApp());
            tray.ContextMenuStrip = menu;
            tray.DoubleClick += (s, e) => ShowMain();

            // İkinci kez açılmaya çalışılırsa bu pencere öne gelir
            var t = new Thread(() => { while (true) { Program.ShowSignal.WaitOne(); try { BeginInvoke((Action)ShowMain); } catch { } } }) { IsBackground = true };
            t.Start();

            Load += async (s, e) => await InitWeb();
            Shown += (s, e) => { if (startHidden) Hide(); };
            FormClosing += (s, e) =>
            {
                if (!exiting && e.CloseReason == CloseReason.UserClosing)
                {
                    e.Cancel = true; Hide();
                    tray.ShowBalloonTip(3000, "Özkaya Personel Takip", "Program arka planda çalışmaya devam ediyor, cihazdan kayıt çekiyor. Kapatmak için saat yanındaki simgeye sağ tıklayın.", ToolTipIcon.Info);
                }
            };
        }

        void ShowMain()
        {
            Show(); if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate(); BringToFront();
        }

        void ExitApp()
        {
            exiting = true; tray.Visible = false;
            Application.Exit();
        }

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
                using (var d = new SaveFileDialog
                {
                    Title = "Aylık yedeği kaydet (USB bellek veya başka bir disk önerilir)",
                    Filter = "Özkaya PDKS yedeği (*.zip)|*.zip",
                    FileName = "Ozkaya-PDKS-Yedek-" + DateTime.Now.ToString("yyyy-MM-dd") + ".zip",
                    OverwritePrompt = true,
                })
                {
                    if (d.ShowDialog(this) != DialogResult.OK) { Reply(new JObject { ["type"] = "backup", ["ok"] = false, ["cancel"] = true }); return; }
                    try
                    {
                        Store.WriteBackup(d.FileName);
                        lock (Store.Lock)
                        {
                            Store.State["lastBackupMonth"] = Store.CurrentMonth();
                            Store.State["lastBackupAt"] = DateTime.Now.ToString("yyyy-MM-dd HH:mm");
                            Store.State["lastBackupPath"] = d.FileName;
                            Store.SaveState();
                        }
                        Reply(new JObject { ["type"] = "backup", ["ok"] = true, ["path"] = d.FileName });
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
            else if (type == "openData")
            {
                try { System.Diagnostics.Process.Start("explorer.exe", "\"" + Store.Dir + "\""); } catch { }
            }
        }
    }
}
