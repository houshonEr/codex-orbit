"""Check path handling in portable and source archives without a build environment."""

import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from scripts import package


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name).resolve() / ".local" / "Downloads" / "星轨"
        self.out = self.root / "release"
        self.out.mkdir(parents=True)
        config = patch.multiple(package, ROOT=self.root, OUT=self.out)
        config.start()
        self.addCleanup(config.stop)
        self.source = self.root / "说明.txt"
        self.source.write_text("示例", encoding="utf8")

    def test_parent_path_is_not_a_project_input(self):
        package.pack("app.zip", {"说明.txt": self.source})
        with zipfile.ZipFile(self.out / "app.zip") as bundle:
            self.assertEqual(bundle.namelist(), ["Codex-Orbit/说明.txt"])
            self.assertEqual(bundle.read("Codex-Orbit/说明.txt").decode(), "示例")

    def test_reject_private_sources_and_invalid_destinations_before_overwrite(self):
        sentinel = self.out / "app.zip"
        sentinel.write_bytes(b"previous")
        bad = [self.root.parent / "elsewhere", self.root / ".LOCAL" / "dev", self.root / ".codex" / "test"]
        for src in bad:
            src.parent.mkdir(exist_ok=True)
            src.write_bytes(b"excluded")
            with self.assertRaises(RuntimeError):
                package.pack("app.zip", {"file": src})
        for dest in ("../other", "/other", "C:/other", "example/../data", ".git/HEAD", "a:b", r"a\b"):
            with self.assertRaises(RuntimeError):
                package.pack("app.zip", {dest: self.source})
        self.assertEqual(sentinel.read_bytes(), b"previous")
