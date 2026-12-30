"""Check the listener boundary before a request reaches the Orbit handler."""

import io
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import Mock, patch

from server.httpd import Server


class ListenerOutputTests(unittest.TestCase):
    def output(self, error, *, local=True, tailnet=False):
        with Server(None, "127.0.0.1", 0, local, tailnet) as server:
            # Simulate socket setup failure without a real client or account.
            stream = Mock()
            stream.makefile.side_effect = error
            out = io.StringIO()
            with redirect_stderr(out), redirect_stdout(out):
                server.process_request_thread(stream, ("simulated-peer", 1234))
            stream.makefile.assert_called_once()
            stream.close.assert_called_once()
            return out.getvalue()

    def test_disconnect_while_opening_socket_has_no_client_log(self):
        for kind in (ConnectionResetError, BrokenPipeError, ConnectionAbortedError, TimeoutError):
            with self.subTest(error=kind.__name__):
                self.assertFalse(self.output(kind("simulated transport detail")))

    def test_unexpected_error_keeps_only_the_category_across_listeners(self):
        for local, tailnet in ((True, False), (False, False), (False, True)):
            with self.subTest(local=local, tailnet=tailnet):
                line = self.output(RuntimeError("simulated private detail"), local=local, tailnet=tailnet)
                self.assertTrue(line.strip() == "Orbit HTTP: RuntimeError")

    def test_closed_diagnostic_stream_does_not_prevent_cleanup(self):
        with Server(None, "127.0.0.1", 0, True) as server:
            request = Mock()
            request.makefile.side_effect = ValueError("simulated private detail")
            out = io.StringIO()
            out.close()
            with patch("sys.stderr", out):
                server.process_request_thread(request, ("simulated-peer", 1234))
            request.close.assert_called_once()
