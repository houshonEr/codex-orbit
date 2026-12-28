"""The standalone Windows edition must work without another Codex installation."""

import hashlib
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.runtime import acquire
from server.accounts import Accounts
from server.codex import CodexError
from server.native import SERVER_NAME, InvalidRuntime, locate, portable_server
from server.proof import isolated_client
from server.settings import Settings


class RuntimeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name).resolve()
        self.runtime = self.path / "runtime" / SERVER_NAME

    def test_lite_vs_incomplete_and_invalid_bundle(self):
        self.assertIsNone(portable_server(self.path))
        self.runtime.parent.mkdir()
        with self.assertRaises(InvalidRuntime):
            portable_server(self.path)
        self.runtime.write_bytes(b"not a valid runtime")
        with self.assertRaises(InvalidRuntime):
            portable_server(self.path)
        with patch("server.native.SERVER_SHA256", hashlib.sha256(self.runtime.read_bytes()).hexdigest()):
            self.assertEqual(portable_server(self.path), self.runtime)
            self.runtime.write_bytes(b"changed since first check")
            with self.assertRaises(InvalidRuntime):
                portable_server(self.path)

    @unittest.skipUnless(os.name == "nt", "Windows portable only")
    def test_installed_beside_program_has_priority_over_path(self):
        self.runtime.parent.mkdir()
        self.runtime.write_bytes(b"fixture")
        with (
            patch.object(sys, "frozen", True, create=True),
            patch.object(sys, "executable", str(self.path / "Orbit.exe")),
            patch.dict(os.environ, {"PATH": "", "ORBIT_CODEX_PATH": ""}),
            patch("server.native.SERVER_SHA256", hashlib.sha256(b"fixture").hexdigest()),
            patch("server.native._desktop_package", side_effect=AssertionError),
        ):
            self.assertEqual(locate("codex"), self.runtime)
            self.runtime.unlink()
            with self.assertRaises(InvalidRuntime):
                locate("codex")

    def test_invalid_helper_is_reported_before_launch(self):
        api = Accounts(self.path, Settings())
        with (
            patch("server.accounts.locate", side_effect=InvalidRuntime),
            patch("server.accounts.CodexProcess") as rpc,
        ):
            api.check()
            self.assertEqual(api.info()["state"], "invalidRuntime")
            self.assertIsNone(api.current())
            rpc.assert_not_called()
        api.close()
        with patch("server.proof.locate", side_effect=InvalidRuntime), self.assertRaises(CodexError) as exc:
            isolated_client(self.path)
        self.assertEqual(exc.exception.code, "invalidRuntime")

    def test_first_run_skips_repeated_checks_but_verifies_again_before_login(self):
        api = Accounts(self.path / "fresh", Settings())
        self.addCleanup(api.close)
        with patch("server.accounts.locate", side_effect=[self.runtime, InvalidRuntime()]) as lookup:
            api.check()
            api.check()
            self.assertEqual(api.info()["state"], "signedOut")
            self.assertEqual(lookup.call_count, 1)
            with self.assertRaises(CodexError) as error:
                api.begin(False)
            self.assertEqual(error.exception.code, "invalidRuntime")
            self.assertEqual(lookup.call_count, 2)
            self.assertFalse(api.home.exists())

    def test_packaging_reuses_verified_download_only(self):
        target = self.path / "cached"
        target.write_bytes(b"existing")
        with patch("scripts.runtime.urllib.request.urlopen") as request:
            acquire(target, "https://example.test", hashlib.sha256(b"existing").hexdigest())
            request.assert_not_called()
            response = request.return_value.__enter__.return_value
            response.geturl.return_value = "https://example.test"
            response.read.side_effect = [b"different", b""]
            with self.assertRaises(RuntimeError):
                acquire(target, "https://example.test", hashlib.sha256(b"new").hexdigest())
            self.assertEqual(target.read_bytes(), b"existing")
