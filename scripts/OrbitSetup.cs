// Compiled with the Windows .NET Framework compiler (C# 5). Release.cs is generated at build time.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Forms;

internal sealed class Entry
{
    internal readonly string Name, Digest;
    internal bool Runtime { get { return Name.StartsWith("runtime/", StringComparison.Ordinal); } }
    internal Entry(string name, string digest) { Name = name; Digest = digest; }
    internal string At(string folder) { return Path.Combine(folder, Name.Replace('/', '\\')); }
}

public static class Installer
{
    const string Manifest = "Orbit.sha256";
    const string ExitHint = "请从系统托盘退出星轨，并关闭占用此目录文件的程序后再试。";
    static readonly Entry[] Files = Release.Files;
    static readonly Version Current = new Version(Release.Version);

    static void Require(bool ok, string message)
    {
        if (!ok) throw new InvalidDataException(message);
    }

    // Only normal files and folders are managed. Reject broken junctions as well.
    static bool Check(string path, bool folder)
    {
        FileAttributes attrs;
        try { attrs = File.GetAttributes(path); }
        catch (FileNotFoundException) { return false; }
        catch (DirectoryNotFoundException) { return false; }
        Require((attrs & (FileAttributes.ReparsePoint | FileAttributes.Device)) == 0
                && attrs.HasFlag(FileAttributes.Directory) == folder,
                "目录中存在链接或同名冲突。请选择普通本地目录。");
        return true;
    }

    static string LocalFolder(string path)
    {
        Require(!String.IsNullOrWhiteSpace(path) && Path.IsPathRooted(path), "请选择本地安装目录。");
        DirectoryInfo dir = new DirectoryInfo(path);
        Require(dir.Parent != null && !dir.FullName.StartsWith(@"\\")
                && new DriveInfo(dir.Root.FullName).DriveType == DriveType.Fixed, "请选择本地磁盘中的子目录。");
        var parents = new Stack<string>();
        for (DirectoryInfo p = dir; p != null; p = p.Parent) parents.Push(p.FullName);
        foreach (string parent in parents) Check(parent, true);
        return dir.FullName.TrimEnd('\\');
    }

    // Explorer passes an absolute file name both on the command line and in a file drop.
    // Reject shell shortcuts, streams, device paths and relative segments before resolving the folder.
    internal static string DropFolder(string[] paths)
    {
        const string hint = "请只拖入一个本地安装目录中的原 Orbit.exe，不能使用快捷方式或链接。";
        Require(paths != null && paths.Length == 1 && !String.IsNullOrWhiteSpace(paths[0]), hint);
        string path = paths[0];
        Require(path.Length > 3 && path[0] < 128 && Char.IsLetter(path[0]) && path[1] == ':' && path[2] == '\\', hint);
        string[] parts = path.Substring(3).Split('\\');
        Require(parts.Length >= 2 && String.Equals(parts.Last(), "Orbit.exe", StringComparison.OrdinalIgnoreCase)
            && parts.All(p => p.Length > 0 && p.IndexOfAny(Path.GetInvalidFileNameChars()) < 0
                && !p.EndsWith(".", StringComparison.Ordinal) && !p.EndsWith(" ", StringComparison.Ordinal)), hint);
        string target = LocalFolder(Path.GetDirectoryName(path));
        Require(!target.Split('\\').Any(p => p.StartsWith(".orbit-previous-", StringComparison.OrdinalIgnoreCase)
                || p.StartsWith(".orbit-stage-", StringComparison.OrdinalIgnoreCase)),
                "这是回滚或暂存目录。请从原安装目录拖入 Orbit.exe。");
        Require(Check(Files[0].At(target), false), hint);
        return target;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct FileInfoByHandle
    {
        public uint Attributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME Created, Accessed, Written;
        public uint Volume, SizeHigh, SizeLow, Links, IndexHigh, IndexLow;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetFileInformationByHandle(Microsoft.Win32.SafeHandles.SafeFileHandle handle,
                                                  out FileInfoByHandle info);

    // Same exclusive-open preflight as Apply, without touching file contents or inspecting processes.
    // Keep only a transient file identity so a stale confirmation cannot become a fresh install.
    internal static Version Review(string sourcePath, string targetPath, bool existing, out string identity)
    {
        const string self = "请选择原安装目录，不要选择助手所在的新解压目录。";
        string source = LocalFolder(sourcePath), target = LocalFolder(targetPath);
        Require(!String.Equals(source, target, StringComparison.OrdinalIgnoreCase), self);
        string exe = Files[0].At(target);
        if (Check(Path.Combine(target, ".orbit-setup.lock"), false)) throw new IOException(ExitHint);
        identity = "";
        if (Check(exe, false)) {
            FileInfoByHandle mark;
            using (var stream = File.Open(exe, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) {
                Require(GetFileInformationByHandle(stream.SafeFileHandle, out mark) && mark.Links == 1,
                        "无法确认此文件是独立的原程序。请勿使用硬链接。");
            }
            string origin = Files[0].At(source);
            if (Check(origin, false)) {
                FileInfoByHandle package;
                using (var stream = File.OpenRead(origin)) {
                    Require(GetFileInformationByHandle(stream.SafeFileHandle, out package)
                            && (mark.Volume != package.Volume || mark.IndexHigh != package.IndexHigh
                                || mark.IndexLow != package.IndexLow), self);
                }
            }
            identity = String.Join("/", mark.Volume, mark.IndexHigh, mark.IndexLow, mark.Written.dwHighDateTime,
                                   mark.Written.dwLowDateTime, mark.SizeHigh, mark.SizeLow);
        }
        Require(!existing || identity != "", "原 Orbit.exe 已不在该位置。请重新拖入原程序或浏览安装目录。");
        Version version = Installed(target);
        Require((version == null) == (identity == ""), "所选程序已变化，请重新检查。");
        if (version != null) identity += "/" + version;
        return version;
    }

    static string Hash(string path)
    {
        if (!Check(path, false)) return "-";
        using (var stream = File.OpenRead(path))
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    public static Version Installed(string destination)
    {
        string target = LocalFolder(destination);
        string exe = Files[0].At(target);
        if (!Check(exe, false)) {
            Require(!Directory.Exists(target) || !Directory.EnumerateFileSystemEntries(target).Any(),
                    "首次安装请选择空目录。升级请选择原 Orbit.exe 所在目录。");
            return null;
        }
        FileVersionInfo info = FileVersionInfo.GetVersionInfo(exe);
        Version installed;
        Require(info.ProductName == "星轨 Orbit" && info.OriginalFilename == "Orbit.exe",
                "此目录中的 Orbit.exe 无法识别为星轨，已停止。");
        Require(Version.TryParse(info.FileVersion, out installed), "无法识别旧版的版本号。");
        Require(installed <= Current, "已安装更高版本。请使用对应版本的助手。");
        return installed;
    }

    public static bool Full(string source)
    {
        return Check(Path.Combine(LocalFolder(source), "runtime"), true);
    }

    static string Previous(string target) { return Path.Combine(target, ".orbit-previous-" + Release.Version); }

    public static bool CanRollback(string destination)
    {
        return Installed(destination) == Current && Check(Previous(destination), true)
            && Check(Path.Combine(Previous(destination), Manifest), false);
    }

    static bool Recognized(Entry file, string path)
    {
        if (file == Files[0]) return true; // Metadata checked in Installed().
        if (file.Runtime) return false; // Unknown runtime files are never overwritten.
        using (var reader = new StreamReader(path)) {
            var buffer = new char[1024];
            string header = new String(buffer, 0, reader.ReadBlock(buffer, 0, buffer.Length));
            if (file.Name == "THIRD_PARTY_NOTICES.txt")
                return header.StartsWith(new String('=', 72)) && header.Contains("Python ");
            if (file.Name.EndsWith(".html")) return header.Contains("<!doctype html>") && header.Contains("星轨");
            return header.StartsWith("星轨") && header.Contains("Codex");
        }
    }

    // A receipt contains no file names or paths. Its rows refer to the compile-time inventory only.
    static string[] RestorePlan(string previous, string[] before)
    {
        string path = Path.Combine(previous, Manifest);
        const string error = "回滚副本不完整，或当前程序已变化。未覆盖任何文件。";
        Require(Check(previous, true) && Check(path, false) && new FileInfo(path).Length < 4096, error);
        Check(Path.Combine(previous, "runtime"), true);
        string[] rows = File.ReadAllLines(path);
        Require(rows.Length == Files.Length, error);
        string[] result = new string[Files.Length];
        for (int i = 0; i < Files.Length; ++i) {
            string[] pair = rows[i].Split(' ');
            Require(pair.Length == 2 && pair[1] == before[i] && (before[i] == Files[i].Digest ||
                    (Files[i].Runtime && before[i] == "-")), error);
            result[i] = pair[0];
            if (result[i] != before[i]) {
                Require(result[i] == Hash(Files[i].At(previous)), error);
                if (Files[i].Runtime) Require(result[i] == "-", error);
            }
        }
        Require(result[0] != "-" && result[0] != before[0] && Installed(previous) < Current, error);
        return result;
    }

    static void Move(string src, string dst)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(dst));
        File.Move(src, dst);
    }

    // Never recursively delete directories. Leave foreign files and unexpected changes untouched.
    static void Clean(string folder, IList<int> indices)
    {
        try {
            if (!Check(folder, true)) return;
            bool runtime = Check(Path.Combine(folder, "runtime"), true);
            foreach (int i in indices) {
                string path = Files[i].At(folder);
                if (Check(path, false)) File.Delete(path);
            }
            string receipt = Path.Combine(folder, Manifest);
            if (Check(receipt, false)) File.Delete(receipt);
            if (runtime) Directory.Delete(Path.Combine(folder, "runtime"));
            Directory.Delete(folder);
        } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }

    public static void Apply(string sourcePath, string targetPath, bool rollback)
    {
        Apply(sourcePath, targetPath, rollback, null);
    }

    internal static void Apply(string sourcePath, string targetPath, bool rollback, string expected)
    {
        string source = LocalFolder(sourcePath), target = LocalFolder(targetPath);
        string actual;
        Version installed = Review(source, target, !String.IsNullOrEmpty(expected), out actual);
        Require(expected == null || actual == expected, "所选程序已变化，未继续操作。请重新检查版本并确认。");
        bool full = Full(source);
        bool upgrade = installed != null && installed < Current;
        string previous = Previous(target);
        if (rollback) Require(CanRollback(target), "此版本没有可用的升级副本。");
        if (upgrade && !rollback) Require(!Check(previous, true), "此目录已保留同版本的回滚副本，未覆盖。");
        bool runtime = Check(Path.Combine(target, "runtime"), true);
        Require(rollback || !runtime || full, "此目录已有运行组件。请使用完整版压缩包升级。");
        Directory.CreateDirectory(target);
        string guard = Path.Combine(target, ".orbit-setup.lock");
        using (new FileStream(guard, FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose)) {
            string[] before = Files.Select(f => Hash(f.At(target))).ToArray();
            string[] after;
            if (rollback) {
                after = RestorePlan(previous, before);
                source = previous;
            } else {
                after = Files.Select(f => f.Runtime && !full ? "-" : f.Digest).ToArray();
                Require(!full || Files.All(f => f.Digest != "-"), "此助手不包含运行组件校验信息。请重新解压对应压缩包。");
                for (int i = 0; i < Files.Length; ++i) {
                    Entry file = Files[i];
                    if (after[i] != "-")
                        Require(Hash(file.At(source)) == after[i], "文件缺失或校验失败，请重新解压完整压缩包。\n" + file.Name);
                    if (before[i] != "-" && before[i] != after[i])
                        Require(Recognized(file, file.At(target)), "同名文件无法确认属于此版本的星轨，已停止。\n" + file.Name);
                }
                Require(Installed(source) == Current, "安装包的程序版本与助手不一致。");
            }
            var changes = Enumerable.Range(0, Files.Length).Where(i => before[i] != after[i]).ToList();
            if (changes.Count == 0) return;
            foreach (int i in changes.Concat(new[] { 0 })) {
                if (before[i] == "-") continue;
                try {
                    using (File.Open(Files[i].At(target), FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { }
                } catch (IOException) { throw new IOException(ExitHint); }
            }
            string work = Path.Combine(target, ".orbit-stage-" + Guid.NewGuid().ToString("N"));
            string stage = Path.Combine(work, "new"), saved = Path.Combine(work, "old");
            var undo = new Stack<Action>();
            bool recovered = true;
            try {
                Directory.CreateDirectory(saved);
                foreach (int i in changes) {
                    Entry file = Files[i];
                    if (after[i] == "-") continue;
                    string path = file.At(stage);
                    Directory.CreateDirectory(Path.GetDirectoryName(path));
                    File.Copy(file.At(source), path);
                    Require(Hash(path) == after[i], "暂存文件校验失败，请核对磁盘状态。");
                }
                if (upgrade)
                    File.WriteAllLines(Path.Combine(saved, Manifest),
                        Enumerable.Range(0, Files.Length).Select(i => before[i] + " " + after[i]));
                // Remove the old executable first and publish the new executable last.
                foreach (int i in changes) {
                    if (before[i] == "-") continue;
                    string src = Files[i].At(target), dst = Files[i].At(saved);
                    Move(src, dst);
                    undo.Push(() => Move(dst, src));
                    Require(Hash(dst) == before[i], "安装过程中原文件发生变化，已停止。");
                }
                foreach (int i in changes.AsEnumerable().Reverse()) {
                    if (after[i] == "-") continue;
                    string src = Files[i].At(stage), dst = Files[i].At(target);
                    Move(src, dst);
                    undo.Push(() => Move(dst, src));
                }
                if (upgrade) Directory.Move(saved, previous);
            } catch {
                while (undo.Count > 0) {
                    try { undo.Pop()(); } catch { recovered = false; }
                }
                Require(recovered, "还原中遇到文件占用。请保留安装目录中的 .orbit-stage- 文件夹以便恢复。");
                throw;
            } finally {
                if (recovered) {
                    Clean(stage, changes);
                    Clean(saved, changes);
                    try { Directory.Delete(work); } catch (IOException) { } catch (UnauthorizedAccessException) { }
                    if (!runtime || (rollback && !Files.Where(f => f.Runtime).Any(f => File.Exists(f.At(target))))) {
                        try { Directory.Delete(Path.Combine(target, "runtime")); }
                        catch (IOException) { } catch (UnauthorizedAccessException) { }
                    }
                }
            }
            if (rollback) Clean(previous, changes);
        }
    }

    public static bool Shortcut(string target, string desktop)
    {
        string path = Path.Combine(desktop, "星轨 Codex Orbit.lnk");
        if (File.Exists(path)) return false;
        string temp = Path.Combine(desktop, ".orbit-" + Guid.NewGuid().ToString("N") + ".lnk");
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic link = shell.CreateShortcut(temp);
        link.TargetPath = Files[0].At(target);
        link.WorkingDirectory = target;
        link.Save();
        try { File.Move(temp, path); }
        finally { if (File.Exists(temp)) File.Delete(temp); }
        return true;
    }
}

public sealed class InstallerForm : Form
{
    readonly string source;
    readonly TextBox pathBox;
    readonly Label state, note;
    readonly Button primary, previous, browse, recheck;
    bool requireExisting;
    string identity;
    readonly CheckBox shortcut, launch;
    readonly BackgroundWorker worker = new BackgroundWorker();
    static readonly Color Ink = Color.FromArgb(31, 62, 59);
    static readonly Color Teal = Color.FromArgb(22, 100, 91);
    static readonly Color Paper = Color.FromArgb(249, 245, 231);
    static readonly Color Muted = Color.FromArgb(82, 99, 92);

    T Put<T>(T control, string text, int x, int y, int w, int h) where T : Control
    {
        control.Text = text;
        control.AutoSize = false;
        control.SetBounds(x, y, w, h);
        Controls.Add(control);
        return control;
    }

    Label Caption(string text, int x, int y, int w, int h, float size, Color color, bool bold)
    {
        var label = Put(new Label(), text, x, y, w, h);
        label.TextAlign = ContentAlignment.MiddleLeft;
        label.Font = new Font(Font.FontFamily, size, bold ? FontStyle.Bold : FontStyle.Regular);
        label.ForeColor = color;
        return label;
    }

    Button ActionButton(string text, int x, int y, int w, int h, bool accent)
    {
        var button = Put(new Button(), text, x, y, w, h);
        button.FlatStyle = FlatStyle.Flat;
        button.FlatAppearance.BorderColor = accent ? Teal : Color.FromArgb(176, 185, 166);
        button.BackColor = accent ? Teal : Paper;
        button.ForeColor = accent ? Color.White : Ink;
        button.Cursor = Cursors.Hand;
        return button;
    }

    static void OrbitArt(object sender, PaintEventArgs args)
    {
        var panel = (Panel)sender;
        var canvas = args.Graphics;
        canvas.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
        canvas.ScaleTransform(panel.Width / 548f, panel.Height / 94f);
        canvas.TranslateTransform(278, 47);
        using (var ring = new Pen(Color.FromArgb(75, 111, 100), 1))
        using (var point = new SolidBrush(Color.FromArgb(233, 206, 148))) {
            canvas.RotateTransform(-36);
            canvas.DrawEllipse(ring, -68, -15, 136, 30);
            canvas.DrawEllipse(ring, -38, -38, 76, 76);
            canvas.DrawEllipse(ring, -25, -25, 50, 50);
            canvas.FillEllipse(point, 30, 9, 8, 8);
            canvas.FillEllipse(point, -4, -4, 8, 8);
        }
    }

    public InstallerForm(string folder, string destination, params string[] inputs)
    {
        source = folder;
        Text = "星轨 Orbit  ·  安装与升级";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        BackColor = Paper;
        ForeColor = Ink;
        Font = new Font("Microsoft YaHei UI", 10);
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        SuspendLayout();
        ClientSize = new Size(548, 423);
        var banner = Put(new Panel(), "", 0, 0, 548, 94);
        banner.BackColor = Ink;
        banner.Paint += OrbitArt;
        var title = Caption("星轨  Orbit", 26, 14, 194, 41, 20, Paper, true);
        var sub = Caption("安装与升级   /   WINDOWS  x64", 29, 54, 192, 25, 9, Color.FromArgb(204, 221, 204), false);
        var edition = Caption("v" + Release.Version + "    " + (Installer.Full(folder) ? "完整版" : "精简版"),
                              338, 26, 180, 34, 11, Color.FromArgb(233, 206, 148), true);
        edition.TextAlign = ContentAlignment.MiddleRight;
        banner.Controls.AddRange(new Control[] { title, sub, edition });
        Caption("选择目录", 26, 110, 106, 28, 11, Ink, true);
        Caption("可将原 Orbit.exe 拖到此窗口或助手图标", 134, 110, 384, 28, 9.5f, Teal, false)
            .TextAlign = ContentAlignment.MiddleRight;
        pathBox = Put(new TextBox { ReadOnly = true, BackColor = Color.White }, "", 30, 148, 394, 30);
        pathBox.TabStop = false;
        browse = ActionButton("浏览…", 434, 145, 84, 32, false);
        browse.Click += Browse;
        state = Caption("", 27, 187, 382, 28, 10, Teal, true);
        recheck = ActionButton("重新检查", 412, 185, 106, 32, false);
        recheck.Click += delegate { RefreshStatus(); };
        note = Caption("", 27, 222, 494, 62, 9.5f, Muted, false);
        shortcut = Put(new CheckBox(), "创建桌面快捷方式", 30, 292, 214, 27);
        launch = Put(new CheckBox(), "完成后启动星轨", 264, 292, 230, 27);
        Put(new Panel(), "", 30, 337, 488, 1).BackColor = Color.FromArgb(212, 214, 193);
        previous = ActionButton("回滚上一版", 30, 358, 137, 40, false);
        primary = ActionButton("", 358, 358, 160, 40, true);
        primary.Click += delegate { Begin(false); };
        previous.Click += delegate { Begin(true); };
        FormClosing += delegate(object sender, FormClosingEventArgs args) { args.Cancel = worker.IsBusy; };
        worker.DoWork += delegate(object sender, DoWorkEventArgs args) {
            string[] request = (string[])args.Argument;
            Installer.Apply(source, request[0], request[1] == "rollback", request[2]);
            args.Result = request[1];
        };
        worker.RunWorkerCompleted += Done;
        AllowDrop = true;
        DragEnter += delegate(object sender, DragEventArgs args) {
            args.Effect = AllowDrop && args.AllowedEffect.HasFlag(DragDropEffects.Copy)
                && args.Data.GetDataPresent(DataFormats.FileDrop, false) ? DragDropEffects.Copy : DragDropEffects.None;
        };
        DragDrop += delegate(object sender, DragEventArgs args) {
            if (!AllowDrop) return;
            string[] files = null;
            try { files = args.Data.GetData(DataFormats.FileDrop, false) as string[]; }
            catch (ExternalException) { }
            SelectProgram(files);
        };
        if (inputs != null && inputs.Length == 0) {
            pathBox.Text = destination;
            RefreshStatus();
        } else SelectProgram(inputs);
        ResumeLayout();
    }

    void SelectProgram(string[] paths)
    {
        requireExisting = true;
        pathBox.Clear();
        try { pathBox.Text = Installer.DropFolder(paths); }
        catch (Exception ex) { Unavailable(ex); return; }
        RefreshStatus();
    }

    void Browse(object sender, EventArgs args)
    {
        using (var picker = new FolderBrowserDialog()) {
            picker.Description = "请选择空目录，或旧版 Orbit.exe 所在目录";
            picker.SelectedPath = Directory.Exists(pathBox.Text) ? pathBox.Text :
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (picker.ShowDialog(this) != DialogResult.OK) return;
            pathBox.Text = picker.SelectedPath;
            requireExisting = false;
            RefreshStatus();
        }
    }

    static string Explain(Exception error)
    {
        if (error is InvalidDataException) return error.Message;
        if (error is UnauthorizedAccessException) return "目录不可写，请选择当前用户可写的本地文件夹。";
        if (error is IOException) return "请从系统托盘退出星轨，关闭占用文件的程序，并检查磁盘空间后再试。";
        return "无法完成操作，请重新解压安装包并检查所选目录。";
    }

    void Unavailable(Exception ex)
    {
        identity = null;
        primary.Enabled = previous.Enabled = false;
        primary.Text = "等待核对";
        recheck.Enabled = pathBox.TextLength != 0;
        state.ForeColor = Color.SaddleBrown;
        bool busy = ex is IOException && !(ex is InvalidDataException) && recheck.Enabled;
        state.Text = busy ? "文件可能被占用，暂不能更新" : "请重新选择安装位置";
        note.Text = busy ? "请先核对运行中的任务、待办和临时授权，再从系统托盘退出星轨。\n关闭占用文件的程序后，点「重新检查」。" : Explain(ex);
    }

    void RefreshStatus()
    {
        try {
            Version old = Installer.Review(source, pathBox.Text, requireExisting, out identity);
            requireExisting = old != null;
            state.Text = old == null ? "为当前用户安装  ·  无需管理员权限"
                : "已有 v" + old + "    →    v" + Release.Version;
            state.ForeColor = Teal;
            note.Text = old == null ? "也可选择原 Orbit.exe 所在目录进行升级。\n仅处理程序文件，保留账号、设备授权和历史快照。"
                : "退出前，请核对运行中的任务、待办和临时授权。\n请先备份，再从系统托盘退出星轨。保留账号、设备授权和历史快照。\n升级后可用这里的「回滚上一版」恢复程序版本。";
            primary.Text = old == null ? "安装" : old == new Version(Release.Version) ? "修复" : "升级";
            previous.Enabled = old != null && Installer.CanRollback(pathBox.Text);
            recheck.Enabled = primary.Enabled = true;
        } catch (Exception ex) { Unavailable(ex); }
    }

    void Begin(bool rollback)
    {
        if (worker.IsBusy || identity == null || !(rollback ? previous : primary).Enabled) return;
        string action = rollback ? "回滚上一版" : primary.Text, target = pathBox.Text, expected = identity;
        AllowDrop = false;
        if (MessageBox.Show(this, "确认" + action + "？\n\n" + target +
            "\n\n仅更改星轨程序文件和随附教程。请核对任务与临时授权后退出星轨。",
            Text, MessageBoxButtons.OKCancel, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2)
            != DialogResult.OK) { AllowDrop = true; return; }
        primary.Enabled = previous.Enabled = recheck.Enabled = browse.Enabled = shortcut.Enabled = launch.Enabled = false;
        UseWaitCursor = true;
        state.Text = "正在校验并更新程序文件…";
        worker.RunWorkerAsync(new string[] { target, rollback ? "rollback" : action, expected });
    }

    void Done(object sender, RunWorkerCompletedEventArgs args)
    {
        UseWaitCursor = false;
        browse.Enabled = shortcut.Enabled = launch.Enabled = true;
        RefreshStatus();
        if (args.Error != null) {
            MessageBox.Show(this, Explain(args.Error), "操作未完成", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            AllowDrop = true;
            return;
        }
        string message = ((string)args.Result == "rollback" ? "回滚" : (string)args.Result) + "完成。\n" +
            Path.Combine(pathBox.Text, "Orbit.exe");
        if (shortcut.Checked) {
            try {
                if (!Installer.Shortcut(pathBox.Text, Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory)))
                    message += "\n已保留桌面上的同名快捷方式。";
            } catch { message += "\n创建快捷方式失败，可直接运行 Orbit.exe。"; }
        }
        MessageBox.Show(this, message, Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
        if (launch.Checked) {
            try {
                Process.Start(new ProcessStartInfo(Path.Combine(pathBox.Text, "Orbit.exe")) {
                    WorkingDirectory = pathBox.Text, UseShellExecute = false
                });
            } catch { MessageBox.Show(this, "请在安装目录中运行 Orbit.exe。", Text); }
        }
        Close();
    }

    [STAThread]
    static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try {
            string target = args.Length == 0 ? Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Codex Orbit") : "";
            Application.Run(new InstallerForm(AppDomain.CurrentDomain.BaseDirectory, target, args));
        } catch (Exception ex) { MessageBox.Show(Explain(ex), "星轨 · 安装与升级"); }
    }
}
