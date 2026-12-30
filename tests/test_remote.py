"""Network and browser session isolation, exercised entirely with fictitious identities."""

import json
import sys
import tempfile
import time
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from server.codex import CodexError, Login
from server.proof import DeviceProof
from server.remote import Remote, RemoteDenied, approved_devices, label_devices, remote_token
from server.settings import Settings
from server.tailnet import Network, Tailnet, parse_status, tail_address, verified_identity
from tests.accounts_fixture import ALICE, BOB, MockAccount
from tests.fixture import Fixture
from tests.tail_fixture import DemoVerification, MockTailnet, status_data, whois_data


class NetworkTests(unittest.TestCase):
    def test_exclusive_address_range(self):
        for addr in (
            "127.0.0.1",
            "100.63.0.0",
            "100.128.0.0",
            "192.168.0.4",
            "::1",
            "www.example.test",
            "",
            None,
        ):
            self.assertFalse(tail_address(addr))
        self.assertTrue(tail_address("100.64.0.1"))
        self.assertTrue(tail_address("100.127.255.254"))

    def test_inventory_has_only_same_owner_untagged_current_devices(self):
        data = status_data()
        net = parse_status(data)
        self.assertEqual(net.state, "ready")
        self.assertEqual(len(net.peers), 2)
        self.assertEqual(net.dns, "demo.example.ts.net")
        self.assertEqual([p.node for p in net.peers], ["phone", "tablet"])
        self.assertNotIn("100.81", json.dumps([p.public() for p in net.peers]))
        self.assertTrue(all(p.phone for p in net.peers))
        self.assertIsNone(net.by_ip("100.81.3.24"))
        data["Peer"]["1"]["Online"] = False
        self.assertFalse(parse_status(data).by_ip("100.81.3.22").online)
        data["Self"]["ID"] = "different"
        self.assertNotEqual(net.by_ip("100.81.3.22").id, parse_status(data).by_ip("100.81.3.22").id)
        data["Self"]["Tags"] = ["tag:server"]
        self.assertEqual(parse_status(data).state, "identity")

    def test_fail_closed_network_states(self):
        self.assertEqual(parse_status({}).state, "offline")
        for section, change in [
            ("Self", {"Online": False}),
            ("Self", {"Expired": True}),
            ("Self", {"KeyExpiry": "not-a-date"}),
            ("Self", {"TailscaleIPs": ["10.1.2.3"]}),
            ("Self", {"ID": ""}),
            ("Self", {"UserID": 0}),
            ("", {"TUN": False}),
            ("", {"BackendState": "Stopped"}),
            ("", {"TailscaleIPs": []}),
        ]:
            data = status_data()
            (data[section] if section else data).update(change)
            self.assertFalse(parse_status(data).peers)
        data = status_data()
        data["Peer"]["2"]["TailscaleIPs"] = data["Peer"]["1"]["TailscaleIPs"]
        self.assertEqual(parse_status(data).state, "identity")
        data = status_data()
        data["Self"]["DNSName"] = "badname.example.test"
        self.assertFalse(parse_status(data).dns)

    def test_whois_cross_check_and_cache(self):
        peer = parse_status(status_data()).peers[0]
        self.assertTrue(verified_identity(peer, whois_data()))
        for change in [
            {"StableID": "replacement"},
            {"User": 43},
            {"Tags": ["tag:peer"]},
            {"Expired": True},
            {"Addresses": ["100.81.3.23/32"]},
            {"Sharer": 1},
        ]:
            response = whois_data()
            response["Node"].update(change)
            self.assertFalse(verified_identity(peer, response))
        wrong = whois_data()
        wrong["UserProfile"]["ID"] = 1
        self.assertFalse(verified_identity(peer, wrong))
        net = Tailnet()
        net._binary = Path(sys.executable)
        with patch.object(net, "_read", side_effect=[status_data(), whois_data(), wrong, OSError]) as read:
            self.assertEqual(len(net.status().peers), 2)
            self.assertTrue(net.verify(peer, 40000))
            self.assertTrue(net.verify(peer, 40001))
            self.assertEqual(read.call_count, 2)
            self.assertFalse(net.verify(peer, 40002, force=True))
            self.assertFalse(net.verify(peer, 0))
            self.assertEqual(net.status(force=True).state, "offline")
            self.assertFalse(net.verify(peer, 40003))


class RemoteTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.mock = MockAccount(Fixture(self.base, 1), path=self.base / "prefs.json")
        self.api = self.mock.api
        self.addCleanup(self.api.close)
        self.net = MockTailnet()
        self.remote = Remote(self.api, self.net, DemoVerification)
        self.addCleanup(self.remote.suspend)
        self.phone, self.tablet = self.net.network.peers
        self.stamp = self.api.current().stamp

    def allow(self, peer, mode="device"):
        self.remote.approve(peer.id, mode, self.stamp)
        return self.remote.identify(peer.ip, 32801, self.net.network.ip, fresh=True)

    def test_local_device_labels_cover_pending_peers_before_filtering(self):
        self.allow(self.phone)
        phone = replace(self.phone, name="星图  A")
        tablet = replace(self.tablet, name="星图 Ａ")
        for peers in [(phone, tablet), (tablet, replace(phone, online=False))]:
            self.net.network = replace(self.net.network, peers=peers)
            info = self.remote.info()
            local = approved_devices(info)
            self.assertEqual([d["id"] for d in local], [phone.id])
            self.assertEqual(local[0]["name"], phone.name)
            self.assertEqual(len(set(d["label"] for d in info["devices"])), 2)
            self.assertEqual(
                local[0]["label"], phone.name + (" · 同名 1" if phone.id < tablet.id else " · 同名 2")
            )
            self.assertEqual(set(local[0]), {"id", "name", "os", "label"})
        self.net.network = replace(self.net.network, peers=(phone,))
        self.assertNotIn("label", approved_devices(self.remote.info())[0])

    def test_reserved_names_and_unavailable_devices(self):
        rows = [
            dict(id="b", name="Scout", os="Demo", approved=True),
            dict(id="a", name="SCOUT", os="Demo", approved=True, unavailable=True),
            dict(id="c", name="scout · 同名 1", os="Demo", approved=False),
        ]
        label_devices(rows)
        self.assertEqual([x.get("label") for x in rows], ["Scout · 同名 3", "SCOUT · 同名 2", None])
        self.assertEqual([x["id"] for x in approved_devices({"devices": rows})], ["b"])

    def test_cannot_use_raw_address_or_forwarded_address(self):
        self.assertIsNone(self.remote.target())
        self.assertIsNone(self.remote.identify(self.phone.ip, 1001, self.net.network.ip))
        self.assertEqual(self.net.checks, 0)
        self.assertFalse(self.remote.enabled())
        self.assertFalse(self.remote.info()["approved"])
        with self.assertRaises(RemoteDenied):
            self.remote.approve(self.phone.id, "device", "wrong-view")
        with self.assertRaises(RemoteDenied):
            self.remote.approve("100.81.3.22", "device", self.stamp)
        with self.assertRaises(RemoteDenied):
            self.remote.approve(self.phone.id, "unknown", self.stamp)
        cap = self.allow(self.phone)
        self.assertTrue(cap)
        self.assertTrue(self.remote.enabled())
        self.assertFalse(self.remote.identify(self.tablet.ip, 2189, self.net.network.ip))
        self.assertFalse(self.remote.identify(self.phone.ip, 2189, "127.0.0.1"))
        self.net.verified = False
        self.assertFalse(self.remote.identify(self.phone.ip, 2189, self.net.network.ip))
        self.net.network = Network("offline")
        self.assertFalse(self.remote.target())
        self.assertTrue(self.remote.info()["devices"][0]["unavailable"])

    def test_cookie_is_bound_to_device_account_and_grant(self):
        phone = self.allow(self.phone)
        tablet = self.allow(self.tablet)
        self.assertFalse(self.remote.authenticated(phone, ""))
        ready, header = self.remote.begin(phone, "device", None)
        self.assertEqual(ready["state"], "ready")
        self.assertIn("HttpOnly", header)
        self.assertIn("SameSite=Strict", header)
        self.assertNotIn(remote_token(header), json.dumps(self.remote.info()))
        self.assertFalse(self.remote.authenticated(tablet, header))
        self.assertTrue(self.remote.authenticated(phone, header))
        self.assertEqual(self.remote.info()["devices"][0]["sessions"], 1)
        self.remote.revoke(self.phone.id)
        self.assertFalse(self.remote.authenticated(phone, header))
        phone2 = self.allow(self.phone)
        self.assertNotEqual(phone2, phone)
        self.assertFalse(self.remote.authenticated(phone2, header))
        with self.assertRaises(RemoteDenied):
            self.remote.begin(phone, "device", None)
        _, header2 = self.remote.begin(phone2, "device", None)
        self.mock.who = BOB
        self.api.check()
        self.assertFalse(self.remote.authenticated(phone2, header2))
        self.assertFalse(self.remote.target())
        self.mock.who = ALICE
        self.api.check()
        self.assertFalse(self.remote.enabled())

    def test_another_running_instance_replaces_the_device_policy(self):
        grant = self.allow(self.phone)
        _, header = self.remote.begin(grant, "device", None)
        second = Settings(self.base / "prefs.json")
        self.assertTrue(self.remote.authenticated(grant, header))
        second.revoke(self.phone.id)
        self.assertFalse(self.remote.authenticated(grant, header))
        self.assertIsNone(self.remote.target())
        second.grant(ALICE.principal, self.phone.id, "device")
        reapproved = self.remote.identify(self.phone.ip, 32801, self.net.network.ip)
        self.assertTrue(reapproved)
        self.assertNotEqual(grant, reapproved)
        self.assertFalse(self.remote.authenticated(reapproved, header))
        _, restored = self.remote.begin(reapproved, "device", None)
        self.assertTrue(self.remote.authenticated(reapproved, restored))
        # Revoking and then granting again in between requests must also end the old login.
        second.revoke(self.phone.id)
        second.grant(ALICE.principal, self.phone.id, "device")
        self.assertFalse(self.remote.authenticated(reapproved, restored))
        second.link(False)
        self.assertIsNone(self.api.current())
        self.assertIsNone(self.remote.target())
        self.assertEqual(self.api.info()["state"], "unlinked")

    def test_missing_permission_file_ends_existing_sessions(self):
        grant = self.allow(self.phone)
        _, token = self.remote.begin(grant, "device", None)
        self.assertTrue(self.remote.authenticated(grant, token))
        (self.base / "prefs.json").unlink()
        self.assertFalse(self.remote.authenticated(grant, token))
        self.assertFalse(self.remote.enabled())
        self.assertIsNone(self.api.current())
        self.api.connect(True)
        self.api.check()
        self.assertIsNotNone(self.api.current())
        self.assertFalse(self.remote.enabled())

    def test_logout_expiry_stop_and_restore(self):
        grant = self.allow(self.phone)
        _, token = self.remote.begin(grant, "device", None)
        self.remote.logout(grant, token)
        self.assertFalse(self.remote.authenticated(grant, token))
        _, next_cookie = self.remote.begin(grant, "device", None)
        with patch("server.remote.SESSION_TTL", -1):
            _, expired = self.remote.begin(grant, "device", None)
        self.assertFalse(self.remote.authenticated(grant, expired))
        self.remote.suspend()
        self.assertTrue(self.remote.enabled())
        self.assertFalse(self.remote.authenticated(grant, next_cookie))
        self.remote.disable()
        self.assertFalse(self.remote.enabled())

    def test_additional_proof_mandatory_and_one_time(self):
        grant = self.allow(self.phone, "chatgpt")
        with self.assertRaisesRegex(RemoteDenied, "proof"):
            self.remote.begin(grant, "device", None)
        result, challenge = self.remote.begin(grant, "chatgpt", None)
        self.assertEqual(result["state"], "starting")
        self.assertFalse(self.remote.authenticated(grant, challenge))
        self.assertEqual(self.remote.poll(grant, challenge)[0]["state"], "waiting")
        self.assertEqual(self.remote.poll(grant, None)[0]["state"], "expired")
        self.assertNotIn("DEMO-0000", str(self.remote.info()))
        pending = next(iter(self.remote._proofs.values()))
        pending.proof.state = "verified"
        done, new = self.remote.poll(grant, challenge)
        self.assertEqual(done["state"], "ready")
        self.assertNotEqual(remote_token(challenge), remote_token(new))
        self.assertFalse(self.remote.authenticated(grant, challenge))
        self.assertTrue(self.remote.authenticated(grant, new))
        self.assertTrue(pending.proof.closed)
        self.assertEqual(self.remote.poll(grant, challenge)[0]["state"], "expired")
        with self.assertRaisesRegex(RemoteDenied, "busy"):
            self.remote.begin(grant, "chatgpt", None)

    def test_wrong_account_or_revoked_pending(self):
        grant = self.allow(self.phone, "chatgpt")
        _, header = self.remote.begin(grant, "chatgpt", None)
        p = next(iter(self.remote._proofs.values()))
        p.proof.state = "mismatch"
        result, cookie = self.remote.poll(grant, header)
        self.assertEqual(result["state"], "mismatch")
        self.assertFalse(remote_token(cookie))
        self.assertFalse(self.remote.authenticated(grant, header))
        grant = self.allow(self.phone, "chatgpt")
        _, header = self.remote.begin(grant, "chatgpt", None)
        p = next(iter(self.remote._proofs.values()))
        self.remote.revoke(self.phone.id)
        self.assertTrue(p.proof.closed)
        with self.assertRaises(RemoteDenied):
            self.remote.poll(grant, header)

    def test_device_verifier_never_accepts_cached_or_unrelated_identity(self):
        class Isolated:
            ephemeral = True
            alive = True

            def __init__(self, who, cached):
                self.ready = cached
                self.who = who

            def identity(self):
                if not self.ready:
                    raise CodexError("signedOut")
                return self.who

            def login_result(self, login):
                self.ready = True
                return True

            def begin_login(self, device):
                return Login("one", "device", "https://auth.openai.com/codex/device", "DEMO-0000")

            def __enter__(self):
                return self

            def __exit__(self, *_):
                self.alive = False

        for who, cached, expected in [
            (ALICE, True, "failed"),
            (BOB, False, "mismatch"),
            (ALICE, False, "verified"),
        ]:
            actor = Isolated(who, cached)
            verifier = DeviceProof(ALICE.principal, lambda _, client=actor: client)
            verifier.start()
            verifier._worker.join(4)
            self.assertFalse(actor.alive)
            self.assertEqual(verifier.status(), {"state": expected})
            verifier.close()
            self.assertEqual(verifier.status(), {"state": "expired"})
        proof = DeviceProof(ALICE.principal)
        proof.deadline = time.monotonic() - 1
        self.assertEqual(proof.status(), {"state": "expired"})
