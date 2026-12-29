"""Local desktop binding. UIA reads the app's selected conversation, never its transport."""

import json
import os
import re
import subprocess
import sys
import threading
from contextlib import closing
from pathlib import Path

from .codex import CodexError
from .media import key, pathstr
from .source import ROLLOUT, UUID, assign, connect, db_file, metadata
from .text import clean, public_prompt

PROGRAM = (
    Path(sys._MEIPASS)
    if getattr(sys, "frozen", False)
    else Path(__file__).resolve().parents[1] / "build/orbit"
) / "DesktopLink.exe"


def available():
    return os.name == "nt" and PROGRAM.is_file()


class Adapter:
    def __init__(self, spec):
        self.spec = spec
        self.target = self.child = None
        self.allow_locked = False

    def read(self):
        """Resolve the latest durable turn from the signed-in user's main thread only."""
        spec, home = self.spec, self.spec["home"]
        with closing(connect(db_file(home, "state"))) as db:
            db.execute("BEGIN")
            projects, roots, assignments, detached, threads, _ = metadata(db, home)
            (row,) = [r for tid, r in threads.items() if key(tid) == spec["thread"]]
            tid, title = row["id"], row["name"]
            assign(row, projects, roots, assignments, detached)
            if (
                not re.fullmatch(UUID, tid)
                or not title
                or title != clean(title)
                or len(title) > 256
                or row["owner"] != spec["principal"]
                or row["archived"]
                or row["project"] != spec["project"]
                or Path(pathstr(row["cwd"])) != spec["root"]
                or self.target
                and self.target != (tid, title)
                or db.execute(
                    "SELECT count(*) FROM threads WHERE name=? OR title=?", (title, title)
                ).fetchone()[0]
                != 1
            ):
                raise CodexError("target")
            self.target = tid, title
            match = ROLLOUT.search(Path(row["rollout_path"] or "").name)
            segment = match[2] if match and match[1] == tid and match[2] else tid
        with closing(connect(db_file(home, "thread_history"))) as db:
            db.execute("BEGIN")
            turns = db.execute(
                "SELECT thread_id,turn_id,status,completed_at FROM thread_turns WHERE thread_id IN (?,?) "
                "ORDER BY started_at DESC,rollout_ordinal DESC LIMIT 2",
                (tid, segment),
            ).fetchall()
            turn = turns[0]
            if (turn["status"] == "inProgress") != (turn["completed_at"] is None):
                raise CodexError("stale")
            messages = []
            for (item,) in db.execute(
                "SELECT item_json FROM thread_items WHERE thread_id=? AND turn_id=? "
                "AND item_type='userMessage' ORDER BY rollout_ordinal",
                (turn["thread_id"], turn["turn_id"]),
            ):
                text = public_prompt(
                    "\n".join(
                        p.get("text") or "" for p in json.loads(item)["content"] if p.get("type") == "text"
                    )
                )
                if text:
                    messages.append(text)
            return dict(
                task=key(tid, turn["turn_id"]),
                previous=key(tid, turns[1]["turn_id"]) if len(turns) > 1 else "",
                state=turn["status"],
                messages=tuple(messages),
            )

    def close(self):
        child, self.child = self.child, None
        if child:
            child.stdin.close()
            if child.poll() is None:
                child.kill()
            child.wait(timeout=2)
            child.stdout.close()

    def _call(self, head, op, validate=None, **fields):
        if not self.child:
            self.child = subprocess.Popen(
                [PROGRAM],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
        child = self.child
        timer = threading.Timer(8, child.kill)
        timer.daemon = True
        timer.start()
        try:
            request = dict(
                op=op,
                title=self.target[1],
                paused=head["state"] == "interrupted",
                allowLocked=self.allow_locked,
                **fields,
            )
            for _ in range(3):
                child.stdin.write(json.dumps(request).encode("ascii") + b"\n")
                child.stdin.flush()
                result = json.loads(child.stdout.readline(32768))
                if result.get("code") != "verify":
                    return result
                request = {"go": bool(validate and validate())}
            raise CodexError("failed")
        except Exception:
            self.close()
            raise
        finally:
            timer.cancel()

    def scan(self, head):
        if head["state"] not in ("inProgress", "interrupted"):
            return {"code": "stale"}
        screen = self._call(head, "check")
        # Selection only changes the visible conversation. The source proof
        # must be complete for either target state, independently of recovery.
        if "canLocate" in screen or "locateKey" in screen:
            if not (
                self.allow_locked
                and screen.get("code") == "target"
                and screen.get("locked") is True
                and screen.get("canLocate") is True
                and isinstance(screen.get("anchor"), str)
                and re.fullmatch(r"[0-9]+:[0-9]+:[0-9]+:", screen["anchor"])
                and isinstance(screen.get("locateKey"), str)
                and re.fullmatch(r"[a-f0-9]{32}", screen["locateKey"])
                and not screen.get("approval")
                and not screen.get("request")
            ):
                return {k: value for k, value in screen.items() if k not in ("canLocate", "locateKey")}
        return screen

    def perform(self, head, screen, action, text, valid):
        def current():
            return self.read() == head and valid()

        locked = screen.get("locked") is True
        if locked and (not self.allow_locked or action == "restore"):
            return False
        if not current() or self.scan(head) != screen or not current():
            return False
        if action == "locate":
            if screen["code"] != "target" or text or screen.get("request") or screen.get("approval"):
                return False
            if locked and (not self.allow_locked or not screen.get("anchor", "").endswith(":")):
                return False
            if not valid():
                return False
            os.startfile("codex://threads/" + self.target[0])
            return True
        if action in ("restore", "reveal"):
            if (
                (action == "reveal") != locked
                or screen["code"] != "minimized"
                or not screen.get("anchor", "").endswith(":")
                or screen.get("request")
                or text
            ):
                return False
        elif screen["code"] != "ok" or action not in ("steer", "suspend", "recover", "accept", "decline"):
            return False
        elif head["state"] == "interrupted":
            if (
                action != "recover"
                or screen.get("recover") is not True
                or screen.get("approval")
                or screen.get("request")
                or not isinstance(text, str)
                or not text.strip()
            ):
                return False
        elif action == "recover":
            return False
        result = self._call(
            head,
            action,
            current,
            expectedLocked=locked,
            text=text,
            anchor=screen["anchor"],
            request=screen.get("request", ""),
        )
        if result["code"] == "uncertain":
            raise CodexError("detached")
        return result["code"] == "sent"
