"""Account-scoped Orbit annotations and project edits, independent of Codex dispatch."""

from __future__ import annotations

import json
import re
import sqlite3
import threading
import time
from contextlib import closing, contextmanager
from dataclasses import dataclass
from uuid import uuid4

from .assistant import project_issues
from .media import key
from .relay import content, ms
from .remote import Grant, RemoteDenied, approved_devices, check_lease, expected_lease
from .source import OTHER

WRITES = {
    "mark": {"image", "kind", "value"},
    "note": {"task", "image", "text", "rect"},
    "resolve": {"id", "done"},
    "issue": {"task", "text"},
    "toggle": {"id", "resolved"},
    "milestone": {"task", "note"},
}
CONTROL = {"status": set(), "enable": {"device", "minutes", "confirm"}, "disable": set()}
LIMIT = 30


def create_tables(db):
    """Use the account's existing project store for one commit per edit and its receipt."""
    db.executescript("""
        CREATE TABLE IF NOT EXISTS review_marks(
            project TEXT NOT NULL, image TEXT NOT NULL, series TEXT NOT NULL,
            liked INTEGER NOT NULL, chosen INTEGER NOT NULL,
            PRIMARY KEY(project,image)
        );
        CREATE UNIQUE INDEX IF NOT EXISTS review_selection ON review_marks(project,series) WHERE chosen=1;
        CREATE TABLE IF NOT EXISTS review_notes(
            project TEXT NOT NULL, id TEXT NOT NULL, task TEXT NOT NULL, image TEXT NOT NULL,
            text TEXT NOT NULL, rect TEXT NOT NULL, done INTEGER NOT NULL, mobile INTEGER NOT NULL,
            created INTEGER NOT NULL, updated INTEGER NOT NULL,
            PRIMARY KEY(project,id)
        );
        CREATE TABLE IF NOT EXISTS review_log(
            project TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL, kind TEXT NOT NULL,
            label TEXT NOT NULL, mobile INTEGER NOT NULL, created INTEGER NOT NULL,
            task TEXT NOT NULL, image TEXT NOT NULL,
            PRIMARY KEY(project,id)
        );
        CREATE INDEX IF NOT EXISTS review_recent ON review_log(project,created DESC);
    """)


def valid_rect(rect):
    """Fractional image coordinates. Permit roundoff on a drag ending at the far edge."""
    if not isinstance(rect, dict) or set(rect) != {"x", "y", "w", "h"}:
        return False
    if not all(type(n) in (int, float) and 0 <= n <= 1 for n in rect.values()):
        return False
    return all(rect[d] > 0 and rect[p] + rect[d] <= 1 + 1e-12 for p, d in (("x", "w"), ("y", "h")))


@contextmanager
def _reader(path):
    if path.parent.is_symlink() or path.is_symlink():
        raise OSError
    if not path.exists():
        yield None
        return
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=2)) as db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN")
        found = db.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='review_marks'"
        ).fetchone()
        yield db if found else None


def _visible(view, pictures, project, task, image):
    if task and view.details.get(task, {}).get("project") != project:
        return False
    if image:
        target = pictures.get(image)
        if not target or target["project"] != project or task and target["task"] != task:
            return False
    return True


def _status_rows(db, project, view, pictures, details):
    marks, notes, log = [], [], []
    if db:
        for r in db.execute("SELECT * FROM review_marks WHERE project=? ORDER BY image", (project,)):
            if _visible(view, pictures, project, "", r["image"]):
                marks.append(dict(image=r["image"], liked=bool(r["liked"]), chosen=bool(r["chosen"])))
        if details:
            for row in db.execute(
                "SELECT * FROM review_notes WHERE project=? ORDER BY done, updated DESC, rowid DESC",
                (project,),
            ):
                if _visible(view, pictures, project, row["task"], row["image"]):
                    note = dict(row)
                    note.pop("project")
                    note.update(
                        done=bool(row["done"]), mobile=bool(row["mobile"]), rect=json.loads(row["rect"])
                    )
                    notes.append(note)
            for row in db.execute(
                """SELECT id,kind,label,mobile,created,task,image FROM review_log
                   WHERE project=? ORDER BY created DESC,rowid DESC""",
                (project,),
            ):
                if _visible(view, pictures, project, row["task"], row["image"]):
                    log.append(dict(row, mobile=bool(row["mobile"])))
                    if len(log) == 50:
                        break
    return dict(marks=marks, notes=notes, log=log)


def _change_mark(db, project, photo, kind, value):
    if kind not in ("liked", "chosen") or type(value) is not bool:
        raise ValueError("请确认标记类型和状态。")
    image, series = photo["id"], photo["snapshot"]["series"]
    row = db.execute(
        "SELECT liked,chosen FROM review_marks WHERE project=? AND image=?", (project, image)
    ).fetchone()
    states = dict(row) if row else dict(liked=False, chosen=False)
    states[kind] = value
    if kind == "chosen" and value:
        # One chosen version per image series. A liked version stays liked when replaced.
        db.execute("UPDATE review_marks SET chosen=0 WHERE project=? AND series=?", (project, series))
    db.execute(
        "INSERT OR REPLACE INTO review_marks VALUES(?,?,?,?,?)",
        (project, image, series, states["liked"], states["chosen"]),
    )
    db.execute("DELETE FROM review_marks WHERE project=? AND liked=0 AND chosen=0", (project,))
    return ("标记满意" if value else "取消满意") if kind == "liked" else ("选用版本" if value else "取消选用")


def _write(db, op, fields, mobile, project, view, pictures):
    task, image = fields.get("task", ""), fields.get("image", "")
    if not _visible(view, pictures, project, task, image):
        raise ValueError("请重新选择当前项目中可见的轮次和已归档图片。")
    if image:
        task = pictures[image]["task"]
    if op == "mark":
        if not image:
            raise ValueError("请选择已归档图片。")
        label = _change_mark(db, project, pictures[image], fields["kind"], fields["value"])
    elif op == "note":
        rect = fields["rect"]
        if rect is not None and (not image or not valid_rect(rect)):
            raise ValueError("请在原图内重新框选区域。")
        text = content(fields["text"], 800)
        now = ms()
        db.execute(
            "INSERT INTO review_notes VALUES(?,?,?,?,?,?,0,?,?,?)",
            (project, uuid4().hex, task, image, text, json.dumps(rect), mobile, now, now),
        )
        label = "提交图片修改意见" if image else "提交下一轮需求"
    elif op == "resolve":
        row = db.execute(
            "SELECT task,image FROM review_notes WHERE project=? AND id=?", (project, fields["id"])
        ).fetchone()
        if not row or type(fields["done"]) is not bool or not _visible(view, pictures, project, *row):
            raise ValueError("请刷新后重新选择待办。")
        task, image = row
        db.execute(
            "UPDATE review_notes SET done=?,updated=? WHERE project=? AND id=?",
            (fields["done"], ms(), project, fields["id"]),
        )
        label = "完成协作待办" if fields["done"] else "重新打开协作待办"
    elif op == "milestone":
        if not task:
            raise ValueError("请选择要标记的轮次。")
        if len(fields["note"]) > 120:
            raise ValueError("里程碑备注不能超过 120 字。")
        note = content(fields["note"], 120) if fields["note"].strip() else ""
        if db.execute("SELECT 1 FROM milestones WHERE project=? AND task=?", (project, task)).fetchone():
            raise ValueError("这轮已有里程碑。如需编辑，请前往电脑工作台。")
        db.execute("INSERT INTO milestones VALUES(?,?,?,?)", (project, task, note, ms()))
        label = "添加里程碑"
    elif op == "issue":
        db.execute(
            "INSERT INTO issues VALUES(?,?,?,?,0,?)",
            (project, uuid4().hex, task, content(fields["text"], 200), ms()),
        )
        label = "添加问题"
    elif op == "toggle":
        item = next((i for i in project_issues(view, project) if i["id"] == fields["id"]), None)
        resolved = fields["resolved"]
        if item is None or type(resolved) is not bool:
            raise ValueError("问题已变化，请刷新后重试。")
        task = item["task"]
        if item["kind"] != "manual" and not resolved:
            db.execute("DELETE FROM issues WHERE project=? AND id=?", (project, item["id"]))
        else:
            text = item["text"] if item["kind"] == "manual" else ""
            db.execute(
                "INSERT OR REPLACE INTO issues VALUES(?,?,?,?,?,?)",
                (project, item["id"], task, text, resolved, ms()),
            )
        label = "解决问题" if resolved else "重新打开问题"
    else:
        raise ValueError("未知协作操作。")
    return label, task, image


@dataclass
class Access:
    project: str
    grant: Grant
    deadline: float
    until: int
    remaining: int = LIMIT


class Collab:
    """One revocable lease. The HTTP handler admits only local or verified private requests."""

    def __init__(self, app, folder):
        self.app = app
        self.folder = folder.resolve()
        self.lock = threading.RLock()
        self.lease: Access | None = None

    def tick(self):
        with self.lock:
            lease = self.lease
            if not lease:
                return
            scope = self.app.accounts.current()
            if (
                self.app.stopping.is_set()
                or time.monotonic() >= lease.deadline
                or ms() >= lease.until
                or not scope
                or scope.principal != lease.grant.principal
                or scope.projects is not None
                and lease.project not in scope.projects
                or not self.app.remote.valid_grant(lease.grant)
            ):
                self.lease = None

    def close(self):
        with self.lock:
            self.lease = None

    def _devices(self, scope):
        info = self.app.remote.info()
        if not scope or info["account"] != scope.stamp:
            raise RemoteDenied()
        return approved_devices(info)

    def _access(self, project, grant):
        lease = self.lease
        if lease and lease.project == project and (not grant or grant == lease.grant):
            return lease
        return None

    def _summary(self, db, projects, view, pictures, grant):
        groups = {}
        for pid in projects:
            auth = self._access(pid, grant)
            groups[pid] = dict(
                project=pid,
                enabled=bool(auth),
                remaining=auth.remaining if auth else 0,
                until=auth.until if auth else 0,
                open=0,
                marks=[],
            )
        if db:
            # Do not load note text or issue text on the home page.
            for pid, image, liked, chosen in db.execute(
                "SELECT project,image,liked,chosen FROM review_marks ORDER BY project,image"
            ):
                if pid in groups and _visible(view, pictures, pid, "", image):
                    groups[pid]["marks"].append(dict(image=image, liked=bool(liked), chosen=bool(chosen)))
            if not grant or self.lease and self.lease.grant == grant:
                for pid, task, image in db.execute(
                    "SELECT project,task,image FROM review_notes WHERE done=0"
                ):
                    if (
                        pid in groups
                        and (not grant or groups[pid]["enabled"])
                        and _visible(view, pictures, pid, task, image)
                    ):
                        groups[pid]["open"] += 1
        for row in groups.values():
            row["rev"] = key(json.dumps(row))
        return dict(projects=list(groups.values()))

    def _edit(self, profiles, op, fields, project, view, pictures, grant, current):
        lease = self._access(project, grant) if grant else None
        if grant and not lease:
            raise RemoteDenied()
        nonce = fields.pop("nonce")
        if not re.fullmatch(
            r"[a-fA-F0-9]{16,64}|[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}", nonce
        ):
            raise ValueError("操作编号无效，请刷新后重试。")
        receipt = key("review", grant.device if grant else "", project, nonce)
        fingerprint = key(op, json.dumps(fields, sort_keys=True))
        with profiles.connect() as db, db:
            create_tables(db)
            db.execute("BEGIN IMMEDIATE")
            previous = db.execute(
                "SELECT fingerprint FROM review_log WHERE project=? AND id=?", (project, receipt)
            ).fetchone()
            if previous:
                if previous["fingerprint"] != fingerprint:
                    raise ValueError("此操作已提交，请核对最近记录后重试。")
                return
            if lease and lease.remaining <= 0:
                raise ValueError("协作次数已用完，请在电脑上重新授权。")
            label, task, image = _write(db, op, fields, bool(grant), project, view, pictures)
            db.execute(
                "INSERT INTO review_log VALUES(?,?,?,?,?,?,?,?,?)",
                (project, receipt, fingerprint, op, label, bool(grant), ms(), task, image),
            )
            self.tick()
            if not current() or lease and lease is not self.lease:
                raise RemoteDenied()
        profiles.last = None
        if lease:
            lease.remaining -= 1

    def act(self, op, body, scope, view, grant, current):
        fields = dict(body)
        reviewed = expected_lease(fields) if op == "disable" else None
        project = fields.pop("project", None) if op != "summary" else None
        known = fields.pop("known", "") if op == "status" else ""
        required = (
            (WRITES[op] | {"nonce"}) if op in WRITES else (set() if op == "summary" else CONTROL.get(op))
        )
        if required is None or set(fields) != required or not isinstance(known, str) or len(known) > 64:
            raise ValueError("请检查协作参数。")
        if any(
            not isinstance(v, str)
            for k, v in fields.items()
            if k not in {"confirm", "minutes", "done", "resolved", "value", "rect"}
        ):
            raise ValueError("协作参数类型无效。")
        if grant and op in ("enable", "disable", "resolve"):
            raise RemoteDenied()

        def valid():
            return bool(
                not self.app.stopping.is_set()
                and scope
                and scope.principal
                and current()
                and self.app.accounts.current() == scope
                and (not grant or grant.principal == scope.principal and self.app.remote.valid_grant(grant))
            )

        # A Tailscale refresh can block for seconds. Do it outside the lock used by
        # automatic image capture, then check the account and device version again.
        devices = self._devices(scope) if not grant and op != "summary" else []
        target = None
        if op == "enable":
            period = fields["minutes"]
            if (
                project == OTHER
                or fields["confirm"] is not True
                or type(period) is not int
                or period not in (30, 120, 480)
            ):
                raise ValueError("请选择项目和授权时长，并确认开启。")
            if not any(d["id"] == fields["device"] for d in devices):
                raise RemoteDenied()
            target = self.app.remote.approved_grant(fields["device"])
            if not target or target.principal != scope.principal:
                raise RemoteDenied()
        board = self.app.board
        with board.lock, self.lock:
            self.tick()
            if not valid() or view.manifest.get("view") != scope.stamp:
                raise RemoteDenied()
            if op == "disable":
                check_lease(reviewed, self.lease)
                if self.lease and self.lease.project != project:
                    raise ValueError("请前往已授权项目关闭手机协作。")
                # An unreadable project database must not keep a permission alive.
                self.lease = None
            # Another tab may have changed the project or removed a snapshot since HTTP validation.
            view = board.account(scope)
            profiles = board.profiles
            expected = self.folder / "projects" / (key("archive", scope.principal) + ".sqlite")
            if (
                not profiles
                or profiles.path != expected
                or view.manifest.get("warning")
                or view.manifest.get("profileWarning")
                or view.manifest.get("view") != scope.stamp
            ):
                raise RemoteDenied()
            projects = [p["id"] for p in view.manifest["projects"]]
            if self.lease and self.lease.project not in projects:
                self.lease = None
            if op != "summary" and (not isinstance(project, str) or project not in projects):
                raise ValueError("请选择当前账号下的项目。")
            pictures = {p["id"]: p for p in view.manifest.get("archive", {}).get("items", [])}
            candidate = None
            if op == "enable":
                if self.lease:
                    raise ValueError("请先关闭已有的手机协作授权。")
                # Publish the grant only if the whole request succeeds, including the status read.
                candidate = Access(project, target, time.monotonic() + period * 60, ms() + period * 60000)
            elif op in WRITES:
                self._edit(profiles, op, fields, project, view, pictures, grant, valid)

            with _reader(profiles.path) as db:
                lease = candidate or self._access(project, grant)
                if op == "summary":
                    lease = self.lease if self.lease and self.lease.grant == grant else None
                    result = self._summary(db, projects, view, pictures, grant)
                else:
                    result = _status_rows(db, project, view, pictures, not grant or lease)
                    result.update(
                        project=project,
                        local=not grant,
                        enabled=bool(lease),
                        device=lease.grant.device if lease and not grant else "",
                        devices=devices,
                        other=self.lease.project if not grant and self.lease and not lease else "",
                        remaining=lease.remaining if lease else 0,
                        until=lease.until if lease else 0,
                    )
                    result["rev"] = key(scope.stamp, json.dumps(result))
                    if known == result["rev"]:
                        result = {"same": True}
            self.tick()
            if not valid() or grant and lease and self.lease is not lease:
                raise RemoteDenied()
            if candidate:
                if not self.app.remote.valid_grant(candidate.grant):
                    raise RemoteDenied()
                self.lease = candidate
            return result
