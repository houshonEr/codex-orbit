"""Release checks use only newly initialized repositories and generated fixtures."""

import io
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from PIL import Image

from scripts import check_release as release


def image():
    with io.BytesIO() as stream:
        Image.new("RGB", (17, 11), (32, 65, 81)).save(stream, "WEBP")
        return stream.getvalue()


def chunk(tag, data):
    return tag + len(data).to_bytes(4, "little") + data + bytes(len(data) & 1)


def riff(data):
    return b"RIFF" + (len(data) + 4).to_bytes(4, "little") + b"WEBP" + data


class WebPTests(unittest.TestCase):
    def test_only_single_decodable_static_vp8_frame_is_accepted(self):
        data = image()
        self.assertTrue(release._plain_webp(data))
        for tag in (b"EXIF", b"XMP ", b"ICCP", b"COMT", b"ANIM", b"JUNK"):
            extension = chunk(tag, b"private")
            with self.subTest(tag=tag):
                self.assertFalse(release._plain_webp(riff(data[12:] + extension)))
                self.assertFalse(release._plain_webp(riff(extension + data[12:])))
        for wrong in (
            b"",
            data[:-1],
            data + b"private",
            riff(data[12:] + b"private"),
            riff(data[12:] * 2),
            riff(chunk(b"VP8L", data[20:])),
            riff(chunk(b"VP8 ", data[20:30])),
            riff(chunk(b"VP8 ", data[20:31]))[:-1] + b"1",
        ):
            self.assertFalse(release._plain_webp(wrong))


@unittest.skipUnless(shutil.which("git"), "Git required for the optional release review")
class ReleaseInventoryTests(unittest.TestCase):
    def setUp(self):
        tmp = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.root = tmp / ".local" / "样例"
        self.root.mkdir(parents=True)
        self.env = {k: v for k, v in os.environ.items() if not k.upper().startswith("GIT_")}
        self.env.update(
            HOME=str(tmp),
            XDG_CONFIG_HOME=str(tmp),
            GIT_CONFIG_NOSYSTEM="1",
            GIT_CONFIG_GLOBAL=os.devnull,
            GIT_ATTR_NOSYSTEM="1",
            GIT_ALLOW_PROTOCOL="",
            GIT_TERMINAL_PROMPT="0",
            GIT_CEILING_DIRECTORIES=str(tmp),
        )
        self.git("init", "--quiet", "--template=")
        self.names = ["README.md", "docs/图示.webp", "web/public/sample.webp", ".gitignore"]
        self.write("README.md", b"demo\n")
        self.write(".gitignore", b"*.local\n")
        self.write("docs/图示.webp", image())
        self.write("web/public/sample.webp", image())
        self.git("add", "--", *self.names)

    def git(self, *args):
        return subprocess.run(
            ["git", "-c", "core.autocrlf=false", *args],
            cwd=self.root,
            env=self.env,
            input=b"",
            capture_output=True,
            check=True,
            timeout=15,
        ).stdout

    def write(self, name, body):
        dest = self.root / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(body)
        return dest

    def reject(self, names=None):
        with self.assertRaises(release.AuditError) as raised:
            release.audit(self.root, self.names if names is None else names)
        message = str(raised.exception)
        self.assertRegex(message, r"^[A-Za-z -]+ \([1-9][0-9]*\)$")
        self.assertNotIn("private", message)
        return message

    def test_matching_unicode_tree_executable_mode_and_unrelated_ignored_file(self):
        self.git("update-index", "--chmod=+x", "README.md")
        self.write("private.local", b"not a release input")
        index = self.root / ".git/index"
        before = index.stat().st_mtime_ns, index.read_bytes()
        with patch.dict(os.environ, {"GIT_INDEX_FILE": "not-the-real-index"}):
            self.assertEqual(release.audit(self.root, self.names), len(self.names))
        self.assertEqual(before, (index.stat().st_mtime_ns, index.read_bytes()))

    def test_undeclared_or_untracked_or_intent_to_add(self):
        name = "private.empty"
        self.write(name, b"")
        self.reject(self.names + [name])
        self.git("add", "-N", "--", name)
        self.assertIn("Incomplete", self.reject(self.names + [name]))
        self.git("add", "--", name)
        self.reject()
        self.assertEqual(release.audit(self.root, self.names + [name]), len(self.names) + 1)

    def test_unsafe_paths_and_duplicates(self):
        for invalid in (
            "",
            ".",
            "docs//x",
            "./sample",
            "../private",
            "/private",
            "docs/../../private",
            r"docs\private",
            "C:/private",
            "docs/private:stream",
            "docs/NUL",
            "docs/.git/config",
            ".LOCAL/data",
            "docs/private.",
            "private\n",
            "README.md",
            "readme.md",
        ):
            with self.subTest(name=invalid):
                self.assertIn("source names", self.reject(self.names + [invalid]))

    def test_staged_symlink_or_submodule_and_unmerged_modes(self):
        oid = self.git("rev-parse", ":README.md").strip().decode("ascii")
        self.git("update-index", "--cacheinfo", f"120000,{oid},README.md")
        self.assertIn("Non-regular", self.reject())
        for mode, stage in (("160000", "0"), ("100644", "1"), ("100644", "3")):
            data = f"{mode} {oid} {stage}\tprivate\0".encode()
            with patch.object(release, "_git", return_value=data):
                self.assertIn("Non-regular", self.reject())

    def test_changed_bytes_and_staged_non_lf_text(self):
        self.write("README.md", b"private\n")
        self.assertIn("Unstaged", self.reject())
        self.write("README.md", b"demo\r\n")
        self.git("add", "README.md")
        self.assertIn("non-LF", self.reject())
        (self.root / "README.md").unlink()
        self.reject()

    def test_ignored_nested_public_files_still_reach_vite(self):
        self.write("web/public/ignored/private.local", b"private")
        self.write("web/public/.other", b"private")
        self.assertEqual(self.reject(), "Undeclared public files (2)")

    def test_linked_directory_is_rejected_even_if_empty(self):
        target = self.root.parent / "private"
        target.mkdir()
        link = self.root / "web/public/private"
        try:
            link.symlink_to(target, target_is_directory=True)
        except OSError:
            # Windows may ban symlink creation. Simulate a directory reparse point instead.
            link.mkdir()
            real = Path.lstat

            def metadata(path):
                if path == link:
                    return SimpleNamespace(st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT)
                return real(path)

            self.enterContext(patch.object(Path, "lstat", metadata))
        self.assertIn("Linked", self.reject())

    def test_declared_hardlink_is_rejected_even_with_matching_bytes(self):
        try:
            (self.root.parent / "private").hardlink_to(self.root / "README.md")
        except OSError:
            self.skipTest("Hardlinks unavailable")
        self.assertIn("Linked", self.reject())

    def test_malformed_images_in_both_asset_roots_are_counted_without_names(self):
        data = image()
        self.write("docs/图示.webp", data + b"private")
        self.write("web/public/sample.webp", riff(data[12:] + chunk(b"XMP ", b"private")))
        self.git("add", "--", *self.names)
        self.assertEqual(self.reject(), "Invalid or non-minimal WebP images (2)")

    def test_index_replaced_during_validation_is_not_reported_as_checked(self):
        compare = release._compare

        def change(*args):
            compare(*args)
            self.write("README.md", b"private\n")
            self.git("add", "README.md")

        with patch.object(release, "_compare", side_effect=change):
            self.assertIn("Index changed", self.reject())

    def test_repository_failure_and_cli_logs_hide_paths_and_git_diagnostics(self):
        with patch.object(release.subprocess, "run", side_effect=OSError("private")):
            self.assertIn("Git unavailable", self.reject())
        out, err = io.StringIO(), io.StringIO()
        with (
            patch.object(sys, "path", sys.path.copy()),
            patch.object(release, "__file__", str(self.root / "scripts/check_release.py")),
            patch("scripts.package.source_files", return_value=self.names),
            redirect_stdout(out),
            redirect_stderr(err),
        ):
            self.assertEqual(release.main(), 0)
            self.write("web/public/private.local", b"private")
            self.assertEqual(release.main(), 1)
        self.assertEqual(out.getvalue(), "Release inventory checked (4)\n")
        self.assertEqual(err.getvalue(), "Undeclared public files (1)\n")
