"""Windows installer integration tests use only a synthetic release and temporary folders."""

from __future__ import annotations

import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts.installer import PROGRAM, RUNTIME, build_installer, compiler

# No silent command line switches are added to the shipped, interactive program.
HARNESS = """
using System;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

class Harness {
    [STAThread]
    static int Main(string[] args) {
        try {
            string src = args[0], dst = args[1];
            switch (args[2]) {
            case "preview":
                Application.EnableVisualStyles();
                using (var f = new InstallerForm(src, dst))
                using (var image = new Bitmap(f.Width, f.Height)) {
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
        "class Stub { static void Main() {} }",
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
        source.write_text(HARNESS, encoding="utf8")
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
