"""Windows installer integration tests use only a synthetic release and temporary folders."""

from __future__ import annotations

import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts.installer import PROGRAM, RUNTIME, build_installer, compiler

# No silent command line switches are added to the shipped, interactive program.
HARNESS = r"""
using System;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Windows.Forms;

class Harness {
    const BindingFlags Private = BindingFlags.NonPublic | BindingFlags.Instance;
    static T Field<T>(InstallerForm f, string name) {
        return (T)typeof(InstallerForm).GetField(name, Private).GetValue(f);
    }

    static void Assert(bool ok, [System.Runtime.CompilerServices.CallerLineNumber] int line = 0) {
        if (!ok) throw new InvalidOperationException("Unexpected installer selection at " + line);
    }

    static void Drop(InstallerForm f, string[] paths) {
        var data = new DataObject(DataFormats.FileDrop, paths);
        var drag = new DragEventArgs(data, 0, 0, 0, DragDropEffects.Copy, DragDropEffects.None);
        typeof(Control).GetMethod("OnDragEnter", Private).Invoke(f, new object[] {drag});
        Assert(drag.Effect == DragDropEffects.Copy);
        typeof(Control).GetMethod("OnDragDrop", Private).Invoke(f, new object[] {drag});
    }

    static void Check(InstallerForm f, string target, string action, bool rollback = false) {
        Button primary = Field<Button>(f, "primary");
        string path = Field<TextBox>(f, "pathBox").Text;
        Assert(f.AllowDrop && f.Controls.OfType<CheckBox>().All(c => !c.Checked));
        Assert(primary.Enabled == (action != null) && Field<Button>(f,"previous").Enabled == rollback);
        Assert((Field<string>(f, "identity") != null) == (action != null));
        if (action != null) {
            Assert(Path.GetFullPath(path) == Path.GetFullPath(target));
            Assert(primary.Text == action);
        } else Assert(path == "" || Path.GetFullPath(path) != Path.GetFullPath(target));
    }

    static void Recheck(InstallerForm f) {
        Button button = Field<Button>(f, "recheck");
        Assert(button.Enabled);
        typeof(Button).GetMethod("OnClick", Private).Invoke(button, new object[] {EventArgs.Empty});
    }

    static void ApplySelection(InstallerForm f, string src, string dst) {
        typeof(Installer).GetMethod("Apply", BindingFlags.NonPublic | BindingFlags.Static)
            .Invoke(null, new object[] {src, dst, false, Field<string>(f, "identity")});
    }

    [STAThread]
    static int Main(string[] args) {
        try {
            string src = args[0], dst = args[1], action = args[2];
            string[] inputs = args.Skip(3).ToArray();
            switch (args[2]) {
            case "select":
            case "invalid":
            case "repair":
                string selected = action == "invalid" ? null : action == "repair" ? "修复" : "升级";
                string location = selected == null ? dst : Path.GetDirectoryName(inputs[0]);
                using (var f = new InstallerForm(src, dst, inputs)) {
                    Check(f, location, selected, action == "repair");
                }
                using (var f = new InstallerForm(src, dst)) {
                    Check(f, dst, "安装");
                    Drop(f, inputs);
                    Check(f, location, selected, action == "repair");
                }
                break;
            case "retry":
                using (var f = new InstallerForm(src, dst)) {
                    using (File.Open(inputs[0], FileMode.Open, FileAccess.Read, FileShare.None)) {
                        Drop(f, inputs);
                        Check(f, dst, null);
                        Assert(Field<Label>(f, "state").Text.Contains("占用"));
                        Assert(Field<Label>(f, "note").Text.Contains("临时授权"));
                    }
                    Recheck(f);
                    Check(f, Path.GetDirectoryName(inputs[0]), "升级");
                }
                break;
            case "replace":
                using (var f = new InstallerForm(src, dst, inputs[0])) {
                    Check(f, Path.GetDirectoryName(inputs[0]), "升级");
                    Drop(f, inputs);
                    Check(f, dst, null);
                    Drop(f, new[] {inputs[0]});
                    Check(f, Path.GetDirectoryName(inputs[0]), "升级");
                }
                break;
            case "changed":
            case "confirmed":
                using (var f = new InstallerForm(src, dst, inputs[0])) {
                    Check(f, dst, "升级");
                    if (action == "confirmed") ApplySelection(f, src, dst);
                    else {
                        File.Move(inputs[0], inputs[1]);
                        try {
                            if (inputs.Length > 2) File.Copy(inputs[2], inputs[0]);
                            bool refused = false;
                            try { ApplySelection(f, src, dst); }
                            catch (TargetInvocationException e) { refused = e.InnerException is InvalidDataException; }
                            Assert(refused);
                            if (inputs.Length == 2) {
                                Recheck(f);
                                Assert(!Field<Button>(f, "primary").Enabled);
                            } else File.Delete(inputs[0]);
                        } finally { File.Move(inputs[1], inputs[0]); }
                    }
                }
                break;
            case "preview":
                Application.EnableVisualStyles();
                using (var f = new InstallerForm(src, dst))
                using (var image = new Bitmap(f.Width, f.Height)) {
                    Field<TextBox>(f, "pathBox").Text = @"D:\Apps\Codex Orbit";
                    f.ShowInTaskbar = false;
                    f.StartPosition = FormStartPosition.Manual;
                    f.Location = new Point(-16000, -16000);
                    f.Show();
                    f.DrawToBitmap(image, new Rectangle(Point.Empty, f.Size));
                    f.Hide();
                    image.Save(args[3]);
                }
                break;
            case "shortcut":
                if (!Installer.Shortcut(dst, args[3])) return 2;
                break;
            case "locked":
                using (File.Open(Path.Combine(dst, "Orbit.exe"), FileMode.Open, FileAccess.Read, FileShare.None))
                    Installer.Apply(src, dst, false);
                break;
            default:
                Installer.Apply(src, dst, args[2] == "rollback");
                break;
            }
            return 0;
        } catch (Exception e) {
            Console.Error.WriteLine(e);
            return 1;
        }
    }
}
"""


def executable(folder: Path, version: str):
    stub = folder.parent / "Stub.cs"
    stub.write_text(
        '[assembly: System.Reflection.AssemblyProduct("星轨 Orbit")]\n'
        f'[assembly: System.Reflection.AssemblyFileVersion("{version}")]\n'
        "class Stub { static void Main() { System.IO.File.WriteAllText("
        'System.IO.Path.Combine(System.AppDomain.CurrentDomain.BaseDirectory, "ran.txt"), "opened"); } }',
        encoding="utf-8-sig",
    )
    subprocess.run([compiler(), "/nologo", f"/out:{folder / 'Orbit.exe'}", stub], check=True)


def fake_release(folder: Path, version: str):
    folder.mkdir()
    executable(folder, version)
    (folder / PROGRAM[1]).write_text("星轨 · Codex Orbit " + version, encoding="utf-8-sig")
    (folder / PROGRAM[2]).write_text("<!doctype html><title>星轨 " + version + "</title>", encoding="utf8")
    (folder / PROGRAM[3]).write_text("=" * 72 + "\nPython " + version, encoding="utf8")


def snapshot(folder: Path):
    return {p.relative_to(folder): p.read_bytes() for p in folder.rglob("*") if p.is_file()}


@unittest.skipUnless(compiler().is_file(), "Requires Windows .NET Framework C# compiler")
class InstallerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.root = Path(temp.name)
        cls.release = cls.root / "新版"
        cls.old = cls.root / "旧版"
        fake_release(cls.release, "1.0.0")
        fake_release(cls.old, "0.7.0")
        (cls.release / "runtime").mkdir()
        for name in RUNTIME:
            (cls.release / name).write_text(name, encoding="utf8")
        setup = build_installer(
            cls.root,
            "1.0.0",
            {name: cls.release / name for name in PROGRAM},
            {name: cls.release / name for name in RUNTIME},
        )
        source = cls.root / "Harness.cs"
        source.write_text(HARNESS, encoding="utf-8-sig")
        cls.harness = source.with_suffix(".exe")
        subprocess.run(
            [compiler(), "/nologo", f"/reference:{setup}", f"/out:{cls.harness}", source], check=True
        )

    def setUp(self):
        temp = tempfile.TemporaryDirectory(dir=self.root)
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.source = self.base / "setup"
        self.target = self.base / "安装 目录"
        shutil.copytree(self.release, self.source)

    def execute(self, action="install", *args, expected=0):
        result = subprocess.run(
            [self.harness, self.source, self.target, action, *args],
            capture_output=True,
            timeout=25,
        )
        self.assertEqual(result.returncode, expected, result.stderr.decode("mbcs", errors="replace"))

    def check_selection(self, action, *paths):
        before = snapshot(self.base)
        folders = {p for p in self.base.rglob("*") if p.is_dir()}
        self.execute(action, *paths)
        self.assertEqual(snapshot(self.base), before)
        self.assertEqual({p for p in self.base.rglob("*") if p.is_dir()}, folders)

    def test_icon_and_window_only_select_existing_installation(self):
        other = self.base / "非默认 目录"
        shutil.copytree(self.old, other)
        exe = other / "Orbit.exe"
        self.check_selection("select", exe)
        self.check_selection("replace", exe, exe)
        self.check_selection("retry", exe)
        guard = other / ".orbit-setup.lock"
        guard.write_bytes(b"busy")
        self.check_selection("invalid", exe)
        guard.unlink()
        self.assertFalse(self.target.exists())
        default, self.target = self.target, other
        original = snapshot(other)
        self.execute("confirmed", exe)
        self.assertEqual(exe.read_bytes(), (self.release / "Orbit.exe").read_bytes())
        self.target = default
        self.check_selection("repair", exe)
        self.check_selection("invalid", other / ".orbit-previous-1.0.0" / "Orbit.exe")
        self.target = other
        self.execute("rollback")
        self.assertEqual(snapshot(other), original)

    def test_invalid_inputs_never_silently_use_default(self):
        other = self.base / "非默认 目录"
        shutil.copytree(self.old, other)
        exe = other / "Orbit.exe"
        renamed = other / "Orbit (copy).exe"
        shutil.copyfile(exe, renamed)
        wrong = self.base / "wrong" / "Orbit.exe"
        wrong.parent.mkdir()
        wrong.write_bytes(b"wrong executable")
        fake_release(self.base / "future", "2.0.0")
        for files in (
            (other,),
            (exe, exe),
            (exe, "--install"),
            (self.source / "Orbit.exe",),
            (other / "Orbit.exe.lnk",),
            (self.base / "future" / "Orbit.exe",),
            (renamed,),
            (wrong,),
            (self.base / "missing" / "Orbit.exe",),
            ("Orbit.exe",),
            (r"\\invalid.invalid\share\Orbit.exe",),
            (str(exe) + ":data",),
            (str(other) + r"\.\Orbit.exe",),
        ):
            with self.subTest(file=files[0]):
                self.check_selection("invalid", *files)
        self.assertFalse(self.target.exists())

    def test_reject_hardlinked_executable(self):
        other = self.base / "other"
        shutil.copytree(self.old, other)
        exe = other / "Orbit.exe"
        hard = self.base / "hard" / "Orbit.exe"
        hard.parent.mkdir()
        hard.hardlink_to(exe)
        self.check_selection("invalid", hard)

    def test_reject_reparse_points_in_selection(self):
        other = self.base / "other"
        shutil.copytree(self.old, other)
        link = self.base / "linked" / "Orbit.exe"
        link.parent.mkdir()
        alias = self.base / "alias"
        try:
            link.symlink_to(other / "Orbit.exe")
            alias.symlink_to(other, target_is_directory=True)
        except OSError as exc:
            if exc.winerror != 1314:
                raise
            # No symlink privilege. Exercise the same reparse-point check using a local junction.
            from _winapi import CreateJunction

            CreateJunction(str(other), str(alias))
        else:
            self.check_selection("invalid", link)
        self.check_selection("invalid", alias / "Orbit.exe")

    def test_stale_confirmation_does_not_retarget_or_install_fresh(self):
        self.target.mkdir()
        exe = self.target / "Orbit.exe"
        original = self.old / "Orbit.exe"
        shutil.copyfile(original, exe)
        self.check_selection("changed", exe, self.base / "moved.exe")
        self.check_selection("changed", exe, self.base / "moved.exe", original)

    def test_install_lite_and_repair_with_optional_shortcut(self):
        shutil.rmtree(self.source / "runtime")
        self.execute()
        self.assertEqual(snapshot(self.source), snapshot(self.target))
        (self.target / PROGRAM[2]).unlink()
        self.execute()
        self.assertEqual(snapshot(self.source), snapshot(self.target))
        desktop = self.base / "mock-desktop"
        desktop.mkdir()
        self.execute("shortcut", desktop)
        link = next(desktop.glob("*.lnk"))
        link.write_bytes(b"existing shortcut")
        self.execute("shortcut", desktop, expected=2)
        self.assertEqual(link.read_bytes(), b"existing shortcut")

    def test_upgrade_and_rollback(self):
        shutil.copytree(self.old, self.target)
        extra = self.target / "other"
        extra.mkdir()
        (extra / "keep").write_bytes(b"untouched")
        original = snapshot(self.target)
        self.execute()
        for name in PROGRAM + RUNTIME:
            self.assertEqual((self.target / name).read_bytes(), (self.source / name).read_bytes())
        self.execute()  # Repair must not destroy the upgrade rollback point.
        self.execute("rollback")
        self.assertEqual(snapshot(self.target), original)
        self.assertFalse((self.target / "runtime").exists())
        self.execute("rollback", expected=1)
        self.assertEqual(snapshot(self.target), original)

    def test_corrupt_source_and_locked_files(self):
        shutil.copytree(self.old, self.target)
        original = snapshot(self.target)
        self.execute("locked", expected=1)
        self.assertEqual(snapshot(self.target), original)
        (self.source / RUNTIME[1]).write_text("changed")
        self.execute(expected=1)
        self.assertEqual(snapshot(self.target), original)
        (self.source / RUNTIME[0]).unlink()
        self.execute(expected=1)
        self.assertEqual(snapshot(self.target), original)

    def test_upgrade_from_full_and_protect_runtime(self):
        shutil.copytree(self.old, self.target)
        shutil.copytree(self.release / "runtime", self.target / "runtime")
        extra = self.target / "runtime" / "keep.txt"
        extra.write_bytes(b"other")
        original = snapshot(self.target)
        self.execute()
        self.execute("rollback")
        self.assertEqual(snapshot(self.target), original)
        (self.target / RUNTIME[0]).write_bytes(b"another application")
        original = snapshot(self.target)
        self.execute(expected=1)
        self.assertEqual(snapshot(self.target), original)
        shutil.rmtree(self.source / "runtime")
        self.execute(expected=1)
        self.assertEqual(snapshot(self.target), original)

    def test_refuse_in_place_reextract_or_overwrite_old_backup(self):
        shutil.copytree(self.old, self.target)
        backup = self.target / ".orbit-previous-1.0.0"
        backup.mkdir()
        (backup / "notes.txt").write_bytes(b"other")
        original = snapshot(self.target)
        self.execute(expected=1)
        self.assertEqual(snapshot(self.target), original)
        self.target = self.source
        original = snapshot(self.target)
        self.execute(expected=1)
        self.assertEqual(snapshot(self.target), original)

    def test_corrupt_backup_and_changed_destination(self):
        shutil.copytree(self.old, self.target)
        self.execute()
        backup = self.target / ".orbit-previous-1.0.0"
        original = (backup / PROGRAM[2]).read_bytes()
        (backup / PROGRAM[2]).write_bytes(b"changed")
        current = snapshot(self.target)
        self.execute("rollback", expected=1)
        self.assertEqual(snapshot(self.target), current)
        (backup / PROGRAM[2]).write_bytes(original)
        (self.target / PROGRAM[1]).write_bytes(b"user changes")
        current = snapshot(self.target)
        self.execute("rollback", expected=1)
        self.assertEqual(snapshot(self.target), current)

    def test_refuse_foreign_files_and_downgrade(self):
        self.target.mkdir()
        (self.target / "keep.txt").write_text("other")
        self.execute(expected=1)
        shutil.copytree(self.old, self.target, dirs_exist_ok=True)
        (self.target / PROGRAM[1]).write_text("unrelated")
        original = snapshot(self.target)
        self.execute(expected=1)
        self.assertEqual(snapshot(self.target), original)
        fake_release(self.base / "future", "2.0.0")
        self.target = self.base / "future"
        original = snapshot(self.target)
        self.execute(expected=1)
        self.assertEqual(snapshot(self.target), original)

    def test_render(self):
        preview = self.base / "preview.png"
        self.execute("preview", preview)
        self.assertTrue(preview.read_bytes().startswith(b"\x89PNG"))
        self.assertGreater(preview.stat().st_size, 8000)
