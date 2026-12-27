"""Synthetic private interface: never register a device or touch real network settings."""

import time

from server.tailnet import Network, Peer, parse_status


def status_data():
    def node(name, ip, owner=42, os="iOS"):
        return {
            "ID": name,
            "UserID": owner,
            "HostName": "演示 " + name,
            "Online": True,
            "OS": os,
            "TailscaleIPs": [ip],
            "InNetworkMap": True,
        }

    return {
        "Self": {**node("computer", "100.81.3.21", os="windows"), "DNSName": "demo.example.ts.net."},
        "TUN": True,
        "TailscaleIPs": ["100.81.3.21"],
        "BackendState": "Running",
        "CurrentTailnet": {"MagicDNSEnabled": True},
        "Peer": {
            "1": node("phone", "100.81.3.22"),
            "2": node("tablet", "100.81.3.23", os="Android"),
            "3": node("other-user", "100.81.3.24", owner=91),
            "4": {**node("tagged", "100.81.3.25"), "Tags": ["tag:server"]},
            "5": {**node("expired", "100.81.3.26"), "KeyExpiry": "2000-01-01T10:30:00Z"},
        },
    }


def whois_data():
    return {
        "Node": {"User": 42, "Addresses": ["100.81.3.22/32"], "StableID": "phone"},
        "UserProfile": {"ID": 42},
    }


class MockTailnet:
    def __init__(self, loopback=False):
        self.source = status_data()
        self.network = parse_status(self.source)
        if loopback:
            # The integration tests listen only on the loopback adapter.
            phone = self.network.peers[0]
            peer = Peer(phone.id, phone.name, phone.os, phone.online, "127.0.0.1", phone.node, phone.owner)
            self.network = Network("ready", "127.0.0.1", "", (peer, *self.network.peers[1:]), "demo-host")
        self.verified = True
        self.checks = 0

    def status(self, force=False):
        return self.network

    def verify(self, peer, port, *, force=False):
        self.checks += 1
        return self.verified and 0 < port < 65536 and peer in self.network.peers


class DemoVerification:
    def __init__(self, owner):
        self.owner = owner
        self.deadline = time.monotonic() + 300
        self.state = "starting"
        self.closed = False

    def start(self):
        self.state = "waiting"

    def status(self):
        if self.state == "waiting":
            return {
                "state": self.state,
                "url": "https://auth.openai.com/codex/device",
                "code": "DEMO-0000",
                "expires": int((time.time() + 120) * 1000),
            }
        return {"state": self.state}

    def close(self):
        self.closed = True
