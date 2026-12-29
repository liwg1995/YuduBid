using System;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace YuduBid.Installer
{
    // This helper runs as the interactive user in an NSIS private plug-in directory.
    // Only NSIS commits the installation, writes shortcuts and launches the installed app.
    internal sealed class Program : Window
    {
        private const string Page = "https://orbit.invalid/index.html";
        private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 4096 };
        private readonly WebView2CompositionControl view;
        private readonly InstallSession session;
        private bool exiting, initialized;

        [STAThread]
        public static int Main(string[] args)
        {
            if (args.Length != 7) return 2;
            try
            {
                var app = new Application();
                app.DispatcherUnhandledException += (s, e) => {
                    Log(e.Exception);
                    e.Handled = true;
                    app.Shutdown(2);
                };
                return app.Run(new Program(args));
            }
            catch (Exception e) { Log(e); return 2; }
        }

        internal static void Log(Exception e) => Log(e.ToString());

        internal static void Log(string message)
        {
            try { File.AppendAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "orbit.log"),
                DateTime.UtcNow.ToString("o") + " " + message + Environment.NewLine, System.Text.Encoding.UTF8); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        private Program(string[] args)
        {
            session = new InstallSession(args, Send, Exit);
            Title = session.Product + " 安装程序";
            WindowStyle = WindowStyle.None;
            ResizeMode = ResizeMode.NoResize;
            AllowsTransparency = true;
            Background = Brushes.Transparent;
            Width = 660;
            Height = 410;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            var work = SystemParameters.WorkArea;
            double scale = Math.Min(1, Math.Min((work.Width-12)/Width, (work.Height-12)/Height));
            Width *= scale;
            Height *= scale;
            view = new WebView2CompositionControl {
                DefaultBackgroundColor = System.Drawing.Color.Transparent,
                ZoomFactor = scale,
            };
            Content = view;
            Closing += (s, e) => {
                if (exiting) return;
                if (!initialized) { exiting=true; File.WriteAllText(SessionFile("cancel"), ""); return; }
                e.Cancel = true;
                Send(new { type = "close" });
            };
            Closed += (s,e) => view.Dispose();
            Loaded += async (s,e) => {
                try { await Initialize(); }
                catch (Exception error) {
                    Log($"WebView2: initialization failed ({error.GetType().Name}, 0x{error.HResult:X8})");
                    Exit(2);
                }
            };
        }

        internal static string SessionFile(string name) => Path.Combine(AppDomain.CurrentDomain.BaseDirectory, name);
        private void Send(object message)
        {
            if (!exiting) view.CoreWebView2?.PostWebMessageAsJson(json.Serialize(message));
        }

        private void Exit(int code)
        {
            if (exiting) return;
            exiting = true;
            Dispatcher.BeginInvoke(new Action(() => Application.Current.Shutdown(code)));
        }

        private static string PrepareWebViewProfile()
        {
            // NSIS owns the short-lived plug-in directory. WebView2 processes may outlive it.
            var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (string.IsNullOrWhiteSpace(local)) throw new DirectoryNotFoundException();
            var profile = Path.Combine(local, "YuDuBid", "Installer", "WebView2");
            // A pre-existing directory can still be unwritable. Check the actual browser
            // subdirectory before starting the controller, which can show a native modal.
            var data = Directory.CreateDirectory(Path.Combine(profile, "EBWebView"));
            using (var probe = new FileStream(Path.Combine(data.FullName, Path.GetRandomFileName()),
                FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 1, FileOptions.DeleteOnClose))
            {
                probe.WriteByte(1);
                probe.Flush();
                probe.Position = 0;
                if (probe.ReadByte() != 1) throw new IOException("WebView2 profile probe failed");
            }
            return profile;
        }

        private async Task Initialize()
        {
            var watchdog = new DispatcherTimer { Interval = TimeSpan.FromSeconds(12) };
            watchdog.Tick += (s, e) => {
                watchdog.Stop();
                if (!initialized) { Log("WebView2: initialization timed out"); Exit(2); }
            };
            watchdog.Start();
            Log("WebView2: checking local profile");
            var profile = await Task.Run(PrepareWebViewProfile);
            if (exiting) return;
            var options = new CoreWebView2EnvironmentOptions { AllowSingleSignOnUsingOSPrimaryAccount = false };
            Log("WebView2: creating environment");
            var env = await CoreWebView2Environment.CreateAsync(null, profile, options);
            if (exiting) return;
            // Policy or an environment variable can redirect the runtime to an untested folder.
            if (!string.Equals(env.UserDataFolder.TrimEnd('\\'), profile, StringComparison.OrdinalIgnoreCase))
            {
                Log("WebView2: profile redirected, using classic installer");
                Exit(2);
                return;
            }
            Log("WebView2: creating controller");
            await view.EnsureCoreWebView2Async(env);
            if (exiting) return;
            var web = view.CoreWebView2;
            web.Settings.AreDevToolsEnabled = false;
            web.Settings.AreDefaultContextMenusEnabled = false;
            web.Settings.AreBrowserAcceleratorKeysEnabled = false;
            web.Settings.IsStatusBarEnabled = false;
            web.Settings.IsZoomControlEnabled = false;
            web.Settings.AreHostObjectsAllowed = false;
            web.Settings.IsGeneralAutofillEnabled = false;
            web.Settings.IsPasswordAutosaveEnabled = false;
            web.NavigationStarting += (s,e) => e.Cancel = e.Uri != Page;
            web.NewWindowRequested += (s,e) => e.Handled = true;
            web.PermissionRequested += (s,e) => e.State = CoreWebView2PermissionState.Deny;
            web.DownloadStarting += (s,e) => e.Cancel = true;
            web.ProcessFailed += (s,e) => {
                Log("WebView2: " + e.ProcessFailedKind);
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                    e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) Exit(2);
            };
            web.SetVirtualHostNameToFolderMapping("orbit.invalid", SessionFile("ui"),
                CoreWebView2HostResourceAccessKind.Deny);
            web.WebMessageReceived += (s, e) => {
                if (exiting || e.Source != Page) return;
                try
                {
                    var cmd = json.Deserialize<Command>(e.TryGetWebMessageAsString());
                    if (cmd == null) return;
                    switch (cmd.type)
                    {
                        case "ready":
                            if (initialized) return;
                            initialized = true;
                            watchdog.Stop();
                            Log("WebView2: ready");
                            Activate();
                            view.Focus();
                            session.Ready();
                            return;
                        case "drag":
                            if (Mouse.LeftButton == MouseButtonState.Pressed) DragMove();
                            return;
                        case "browse":
                            if (session.CanConfigure) Dispatcher.BeginInvoke(new Action(() => Browse(cmd.path)));
                            return;
                        default:
                            if (initialized) session.Handle(cmd);
                            return;
                    }
                }
                catch (Exception error) { Log(error); Exit(2); }
            };
            web.Navigate(Page);
        }

        private void Browse(string path)
        {
            if (!session.CanConfigure) return;
            using (var picker = new System.Windows.Forms.FolderBrowserDialog {
                Description = "选择安装目录（请选择空文件夹）",
                SelectedPath = Directory.Exists(path) ? path : Path.GetDirectoryName(session.DefaultPath),
                ShowNewFolderButton = true
            })
            {
                var owner = new PickerOwner { Handle = new System.Windows.Interop.WindowInteropHelper(this).Handle };
                if (picker.ShowDialog(owner) == System.Windows.Forms.DialogResult.OK)
                    Send(new { type = "path", path = picker.SelectedPath });
            }
        }

        private sealed class PickerOwner : System.Windows.Forms.IWin32Window { public IntPtr Handle { get; set; } }
    }

    internal class Command
    {
        public string type { get; set; }
        public string path { get; set; }
        public bool desktop { get; set; }
    }
}
