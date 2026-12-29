using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using static YuduBid.Installer.Program;

namespace YuduBid.Installer
{
    internal sealed class InstallSession
    {
        private enum Phase { Options, Preparing, Paused, Installing, Done, Launching, Failed, Closed }
        private Phase phase = Phase.Options;
        internal bool CanConfigure => phase == Phase.Options;
        internal readonly string Product, DefaultPath;
        private readonly string version, digest, plugins;
        private readonly long unpacked;
        private readonly Process installer;
        private readonly bool machine;
        private readonly Action<object> send;
        private readonly Action<int> exit;
        private readonly TaskCompletionSource<bool> terminated = new TaskCompletionSource<bool>();
        private TaskCompletionSource<bool> resume;
        private int last = -1;
        private bool removingOldVersion;
        private bool IsUpgrade => machine || ExistingApp(DefaultPath);

        private bool ExistingApp(string dir) => File.Exists(Path.Combine(dir, Product + ".exe")) &&
            File.Exists(Path.Combine(dir, "Uninstall " + Product + ".exe"));

        internal InstallSession(string[] args, Action<object> send, Action<int> exit)
        {
            DefaultPath = args[0];
            version = args[1];
            Product = args[2];
            unpacked = Math.Max(1L, long.Parse(args[3])) * 1024;
            digest = args[4];
            installer = Process.GetProcessById(int.Parse(args[5]));
            machine = args[6] == "all";
            plugins = Directory.GetParent(AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\')).FullName;
            this.send = send;
            this.exit = exit;
        }

        internal async void Ready()
        {
            send(new { type = "init", path = DefaultPath, version, desktop = true, productName = Product,
                machine, upgrade = IsUpgrade });
            while (phase != Phase.Closed && !installer.HasExited) await Task.Delay(300);
            if (phase == Phase.Closed) return;
            if (phase == Phase.Installing)
            {
                Error(removingOldVersion ? $"卸载旧版本时升级中断。请确认「{Product}」已退出，再重新运行安装程序。" :
                    machine ? "升级未完成。请确认 Windows 管理员授权和磁盘空间后重试。" :
                    "安装程序提前结束，请检查磁盘空间和目录权限后重试。", false);
                await Task.WhenAny(terminated.Task, Task.Delay(15000));
            }
            exit(1);
        }

        private void Finish(string marker)
        {
            phase = Phase.Closed;
            File.WriteAllText(SessionFile(marker), "");
            resume?.TrySetResult(false);
            terminated.TrySetResult(true);
            exit(0);
        }

        internal void Handle(Command cmd)
        {
            switch (cmd.type)
            {
                case "classic" when CanConfigure: Finish("classic"); break;
                case "install" when CanConfigure: Install(cmd.path, cmd.desktop); break;
                case "pause" when phase == Phase.Preparing:
                    phase = Phase.Paused;
                    resume = new TaskCompletionSource<bool>();
                    send(new { type = "paused" });
                    break;
                case "resume" when phase == Phase.Paused:
                    phase = Phase.Preparing;
                    resume.TrySetResult(true);
                    break;
                case "cancel" when phase == Phase.Paused: Finish("cancel"); break;
                case "close" when CanConfigure || phase == Phase.Failed || phase == Phase.Done:
                    Finish(phase == Phase.Done ? "exit" : "cancel");
                    break;
                case "launch" when phase == Phase.Done: WaitForMainWindow(); break;
            }
        }

        private async void WaitForMainWindow()
        {
            phase = Phase.Launching;
            try
            {
                File.WriteAllText(SessionFile("launch"), "");
                var wait = Stopwatch.StartNew();
                while (wait.Elapsed < TimeSpan.FromSeconds(30) && !installer.HasExited)
                {
                    bool visible = false;
                    foreach (var process in Process.GetProcessesByName(Product))
                        using (process)
                        {
                            try { visible |= process.MainWindowHandle != IntPtr.Zero; }
                            catch (InvalidOperationException) { } // A short-lived Electron helper exited.
                        }
                    if (visible) { Finish("exit"); return; }
                    await Task.Delay(120);
                }
            }
            catch (Exception e) { Log(e); }
            Error($"安装已完成，未检测到主窗口。请从开始菜单打开「{Product}」。", false);
        }

        private void Error(string message, bool retryable)
        {
            if (phase == Phase.Closed) return;
            phase = retryable ? Phase.Options : Phase.Failed;
            send(new { type = "error", message, retryable });
        }

        private void Progress(int percent, string status, bool uninstalling = false)
        {
            if (percent <= last || (phase != Phase.Preparing && phase != Phase.Installing)) return;
            if (uninstalling != removingOldVersion) Log(status);
            removingOldVersion = uninstalling;
            last = percent;
            send(new { type = "progress", percent, status, cancellable = phase == Phase.Preparing, uninstalling });
        }

        private string Validate(string path)
        {
            if (string.IsNullOrWhiteSpace(path) || path.Length > 180 ||
                !Regex.IsMatch(path, @"^[a-zA-Z]:\\.+") || path.IndexOfAny("<>:\"|?*'/%\r\n".ToCharArray(), 2) >= 0 ||
                path.Substring(3).Split('\\').Any(p => p.Length == 0 || p.Trim() != p || p.EndsWith(".") ||
                    Regex.IsMatch(p, @"^(CON|PRN|NUL|AUX|COM\d|LPT\d)(\.|$)", RegexOptions.IgnoreCase)))
                throw new ArgumentException("请选择本地磁盘中的专用目录，路径长度不超过 180 个字符。");
            path = Path.GetFullPath(path);
            var drive = new DriveInfo(path);
            // NSIS keeps the packed file and 7z-out until it has copied the app and cached the
            // installer. Count these together when TEMP, LOCALAPPDATA and the target share a drive.
            var payload = new FileInfo(SessionFile("payload.7z"));
            long installerBytes = new FileInfo(installer.MainModule.FileName).Length;
            var reservations = new[] {
                (dir: path, bytes: unpacked),
                (dir: plugins, bytes: unpacked + (payload.Exists ? 0L : installerBytes)),
                (dir: Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), bytes: installerBytes)
            };
            if (drive.DriveType != DriveType.Fixed || !drive.IsReady ||
                reservations.GroupBy(item => Path.GetPathRoot(item.dir), StringComparer.OrdinalIgnoreCase)
                    .Any(group => new DriveInfo(group.Key).AvailableFreeSpace < group.Sum(item => item.bytes)))
                throw new ArgumentException("请检查安装盘与系统临时目录的可用空间，并选择本地固定磁盘。");
            bool same = string.Equals(path, DefaultPath, StringComparison.OrdinalIgnoreCase);
            if (!same && IsUpgrade)
                throw new ArgumentException("升级时请保留原安装位置。如需更改，请使用传统安装向导。");
            if (File.Exists(path) || (Directory.Exists(path) && Directory.EnumerateFileSystemEntries(path).Any() &&
                !(same && ExistingApp(path))))
                throw new ArgumentException($"目标文件夹不是空目录。请为「{Product}」选择单独的文件夹。");
            var folder = new DirectoryInfo(path);
            while (!folder.Exists) folder = folder.Parent ?? throw new ArgumentException("无法访问这个安装目录。");
            for (var node = folder; node != null; node = node.Parent)
                if ((node.Attributes & FileAttributes.ReparsePoint) != 0)
                    throw new ArgumentException("请直接选择本地目录，避免使用目录链接。");
            // Only NSIS may modify an all-users installation after Windows elevation.
            if (!machine)
                using (new FileStream(Path.Combine(folder.FullName, Path.GetRandomFileName()), FileMode.CreateNew,
                    FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose)) { }
            bool running = false;
            foreach (var process in Process.GetProcessesByName(Product))
                using (process) running |= !process.HasExited;
            if (running) throw new ArgumentException($"请先保存工作并退出「{Product}」，再继续安装。");
            return path;
        }

        private async Task<bool> Continue()
        {
            if (phase == Phase.Paused) await resume.Task;
            return phase == Phase.Preparing && !installer.HasExited;
        }

        private async Task Verify()
        {
            using (var sha = SHA512.Create())
            using (var file = new FileStream(SessionFile("payload.7z"), FileMode.Open, FileAccess.Read,
                FileShare.Read, 131072, FileOptions.Asynchronous | FileOptions.SequentialScan))
            {
                var data = new byte[512 * 1024];
                int read;
                while ((read = await file.ReadAsync(data, 0, data.Length)) > 0)
                {
                    if (!await Continue()) return;
                    sha.TransformBlock(data, 0, read, null, 0);
                    Progress(8 + (int)(20 * file.Position / file.Length), "正在校验安装文件");
                    if (file.Position % (8 * 1024 * 1024) == 0) await Task.Yield();
                }
                sha.TransformFinalBlock(Array.Empty<byte>(), 0, 0);
                if (!string.Equals(BitConverter.ToString(sha.Hash).Replace("-", ""), digest, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("安装文件校验失败，请重新下载安装包。");
            }
        }

        private async void Install(string candidate, bool desktop)
        {
            phase = Phase.Preparing;
            last = -1;
            try
            {
                string path = Validate(candidate);
                Progress(1, "正在准备安装文件");
                File.WriteAllText(SessionFile("prepare"), "");
                var wait = Stopwatch.StartNew();
                while (!File.Exists(SessionFile("packed")))
                {
                    if (!await Continue()) return;
                    if (File.Exists(SessionFile("packed"))) break;
                    if (wait.Elapsed > TimeSpan.FromMinutes(2))
                        throw new InvalidDataException("读取安装文件超时，请重新打开安装程序，或使用高级安装。");
                    await Task.Delay(60);
                }
                if (!await Continue()) return;
                Progress(8, "正在校验安装文件");
                await Verify();
                if (!await Continue()) return;
                Validate(path);
                File.WriteAllText(SessionFile("target.txt"), path, new UnicodeEncoding(false, false));
                if (!desktop) File.WriteAllText(SessionFile("no-shortcut"), "");
                // From here NSIS may already have removed the previous version. Never interrupt it.
                phase = Phase.Installing;
                Progress(30, machine ? "正在准备升级，请留意 Windows 授权提示" :
                    IsUpgrade ? "正在准备升级文件" : "正在准备安装文件");
                File.WriteAllText(SessionFile("commit"), "");
                await MonitorInstall(path);
            }
            catch (ArgumentException e) { Error(e.Message, phase == Phase.Preparing); }
            catch (InvalidDataException e) { Error(e.Message, false); }
            catch (Exception e)
            {
                Log(e);
                Error("无法完成安装，请检查目录写入权限和磁盘空间。", phase == Phase.Preparing);
            }
        }

        private static long Bytes(string dir)
        {
            try
            {
                if (!Directory.Exists(dir)) return 0;
                return new DirectoryInfo(dir).EnumerateFiles("*", SearchOption.AllDirectories).Sum(f => f.Length);
            }
            catch (IOException) { return 0; }
            catch (UnauthorizedAccessException) { return 0; }
        }

        private async Task MonitorInstall(string target)
        {
            var staging = Path.Combine(plugins, "7z-out");
            bool awaitingElevation = machine;
            while (phase == Phase.Installing && !installer.HasExited)
            {
                if (File.Exists(SessionFile("done")))
                {
                    if (!File.Exists(Path.Combine(target, Product + ".exe")) ||
                        !File.Exists(Path.Combine(target, "resources", "app.asar")))
                        throw new InvalidDataException("安装文件不完整，请重新下载安装包。");
                    phase = Phase.Done;
                    send(new { type = "done" });
                    return;
                }
                if (awaitingElevation && File.Exists(SessionFile("stage.txt")))
                {
                    staging = File.ReadAllText(SessionFile("stage.txt"), Encoding.Unicode);
                    awaitingElevation = false;
                    Progress(31, "正在准备升级文件");
                }
                // NSIS keeps old-uninstaller.exe after ExecWait. The new package or its
                // extraction directory takes precedence, including in the UAC child's session.
                bool extracting = Directory.Exists(staging);
                if (last < 33)
                {
                    string session = Path.GetDirectoryName(staging);
                    if (extracting || File.Exists(Path.Combine(session, "app-64.7z")))
                        Progress(33, "正在准备解压程序文件");
                    else if (!removingOldVersion && File.Exists(Path.Combine(session, "old-uninstaller.exe")))
                        Progress(32, "正在卸载旧版本", uninstalling: true);
                }
                long bytes = extracting ? await Task.Run(() => Bytes(staging)) : 0;
                if (bytes > 0)
                {
                    Progress(34 + (int)(44 * Math.Min(bytes, unpacked) / unpacked), "正在解压程序文件");
                    if (bytes >= unpacked * .98)
                    {
                        long written = await Task.Run(() => Bytes(target));
                        if (written > 0)
                            Progress(80 + (int)(17 * Math.Min(written, unpacked) / unpacked), "正在写入程序文件");
                    }
                }
                await Task.Delay(160);
            }
        }
    }
}
