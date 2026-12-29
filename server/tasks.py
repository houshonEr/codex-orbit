"""Project one explicit user turn into a card, its result and an event timeline."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath

from .brief import summarize
from .media import Photo, key, pathstr, prioritize_cover, project_file
from .text import (
    ATTACHMENT,
    FILE,
    LINK,
    category,
    clean,
    flat,
    highlights,
    public_prompt,
    shorten,
    title_for,
)

ARTIFACTS = frozenset(
    (
        ".pdf .docx .doc .odt .pptx .ppt .xlsx .xls .csv .tsv .md .txt .tex .html .htm "
        ".svg .zip .7z .rar .tar .gz .bundle .msi .exe .dmg .mp4 .webm .avi .mov .mkv .figproj "
        ".wav .mp3 .m4a .fig .eps .psd .ipynb .py .js .ts .jsx .tsx .vue .rs .m .cpp .sql "
        ".json .css .cmd .bat .ps1 .sh .rtf .ods .odp .blend .stl"
    ).split()
)

STATUS = {
    "inProgress": "running",
    "in_progress": "running",
    "running": "running",
    "completed": "done",
    "interrupted": "interrupted",
    "failed": "failed",
    "aborted": "interrupted",
    "cancelled": "interrupted",
    "error": "failed",
}


def to_ms(seconds: int | float | None) -> int:
    return int(seconds * 1000 if seconds and seconds < 100_000_000_000 else seconds or 0)


def file_stats(change: dict, cwd: str) -> dict | None:
    name = pathstr(str(change.get("path", "")))
    root = pathstr(cwd) + "/"
    if not name:
        return None
    if name.casefold().startswith(root.casefold()):
        name = name[len(root) :]
    elif name.startswith("/") or ":/" in name or ".." in PurePosixPath(name).parts:
        name = PurePosixPath(name).name
    k = change.get("kind") or "update"
    kind = (k.get("type") if isinstance(k, dict) else k) or "update"
    kind = kind if kind in ("add", "delete", "update", "move") else "update"
    patch = change.get("diff") or change.get("unified_diff") or change.get("content") or ""
    lines = patch.splitlines()
    added = sum(1 for s in lines if s.startswith("+") and not s.startswith("+++ "))
    removed = sum(1 for s in lines if s.startswith("-") and not s.startswith("--- "))
    if kind in ("add", "delete") and not patch.startswith(("@@ ", "--- ")):
        added, removed = (len(lines), 0) if kind == "add" else (0, len(lines))
    return {"name": clean(name), "kind": kind, "add": added, "del": removed, "edits": 1}


@dataclass
class Turn:
    uid: str
    state: str
    start: int
    end: int
    duration: int = 0
    updated: int = 0
    requests: list = field(default_factory=list)
    notes: list = field(default_factory=list)
    result: str = ""
    changes: dict = field(default_factory=dict)
    candidates: list = field(default_factory=list)
    steps: list = field(default_factory=list)
    step_time: int = 0
    commands: int = 0
    events: list[tuple[int, str]] = field(default_factory=list)

    def take(self, item: dict, stamp: int, cwd: str, final=False):
        kind = item.get("type", "")
        if not isinstance(kind, str):
            return
        kind = kind.replace("_", "").lower()
        self.updated = max(self.updated, stamp)
        if kind == "usermessage":
            parts = item.get("content", [])
            if not isinstance(parts, list):
                return
            text = "\n".join(
                p.get("text") or "" for p in parts if isinstance(p, dict) and p.get("type") == "text"
            )
            prompt = public_prompt(text)
            if prompt:
                self.requests.append({"time": stamp, "text": prompt})
            for part in parts:
                if isinstance(part, dict) and part.get("type") in ("local_image", "localImage"):
                    self.candidates.append(("input", part.get("path", ""), stamp))
        elif kind == "agentmessage":
            if item.get("phase") in ("analysis", "reasoning", "hidden") or item.get("channel") == "analysis":
                return
            raw = item.get("text") or ""
            if not isinstance(raw, str):
                return
            msg = clean(raw)
            questions = item.get("questions")
            if not msg and isinstance(questions, list):
                msg = "\n\n".join(
                    q
                    for entry in questions
                    if isinstance(entry, dict) and (q := clean(entry.get("question")))
                )
            # Async questions can carry both phase=final_answer AND be the
            # temporary final_agent_item_id while the actual task is still live.
            interim = item.get("delivery") == "async" or bool(questions)
            if not interim and (final or item.get("phase") in ("final_answer", "finalAnswer")):
                self.result = msg
                self.candidates.extend(("result", m[2], stamp) for m in LINK.finditer(raw))
                self.candidates.extend(("result", m[1], stamp) for m in ATTACHMENT.finditer(raw))
            elif msg and (not self.notes or self.notes[-1]["text"] != msg):
                # A published preview may be replaced before the final message.
                # Treat it as a process image, subject to the separate opt-in.
                self.candidates.extend(
                    ("review", m[2], stamp) for m in LINK.finditer(raw) if FILE.search(m[2])
                )
                self.candidates.extend(
                    ("review", m[1], stamp) for m in ATTACHMENT.finditer(raw) if FILE.search(m[1])
                )
                self.notes.append(
                    {"time": stamp, "text": msg, "kind": "question" if questions else "message"}
                )
                self.events.append((stamp, "notes"))
        elif kind == "imagegeneration" and item.get("status", "completed") == "completed":
            # Accept saved workspace files only. Never load remote or embedded tool payloads.
            for field_name in ("savedPath", "saved_path", "path"):
                raw = item.get(field_name)
                if isinstance(raw, str) and FILE.search(raw):
                    self.candidates.append(("result", raw, stamp))
                    break
        elif kind == "imageview":
            self.candidates.append(("review", item.get("path", ""), stamp))
        elif kind == "filechange" and item.get("status", "completed") == "completed":
            self.events.append((stamp, "patches"))
            for entry in item.get("changes") or []:
                if not isinstance(entry, dict):
                    continue
                row = file_stats(entry, cwd)
                if not row:
                    continue
                path = entry.get("path")
                if row["kind"] != "delete" and isinstance(path, str) and FILE.search(path):
                    self.candidates.append(("result", path, stamp))
                old = self.changes.get(row["name"])
                if old:
                    if old["kind"] == "add" and row["kind"] == "update":
                        row["kind"] = "add"
                    for attr in ("add", "del", "edits"):
                        row[attr] += old[attr]
                row["time"] = stamp
                self.changes[row["name"]] = row
        elif kind in ("plan", "planupdate", "planupdated", "turnplanupdated"):
            entries = item.get("plan")
            if isinstance(entries, list):
                self.steps = []
                for entry in entries:
                    if not isinstance(entry, dict) or not (text := clean(entry.get("step", ""))):
                        continue
                    status = entry.get("status", "pending")
                    if status not in ("completed", "pending", "in_progress", "inProgress"):
                        status = "unknown"
                    self.steps.append({"text": text, "status": status})
                self.step_time = stamp
        elif kind == "commandexecution":
            self.commands += 1
            self.events.append((stamp, "commands"))

    def news(self, state: str, step: str | None, updated: int):
        """A visible change distinct from command counts, time ticks and image reloads."""
        latest = self.notes[-1] if self.notes else {}
        request = self.requests[-1] if self.requests else {}
        if state != "running":
            when = self.end or updated
            kind = state
            text = self.result or latest.get("text", "")
        elif latest and latest["time"] >= request.get("time", 0):
            kind = "question" if latest.get("kind") == "question" else "progress"
            when = max(latest["time"], self.step_time)
            text = latest["text"]
        else:
            kind = "progress" if step or len(self.requests) > 1 else "started"
            when = max(request.get("time", self.start), self.step_time)
            text = request.get("text", "")
        return {"kind": kind, "time": when, "rev": key(kind, str(when), text, step or "")}

    def project(
        self,
        thread: dict,
        root: Path | None,
        number: int,
        latest: bool,
        now: int,
        photos: dict,
        locations: dict,
    ):
        state = STATUS.get(self.state, "unknown")
        updated = max(self.start, self.updated, self.end)
        if state == "running" and (not latest or now - updated > 90 * 60 * 1000):
            state = "unknown"
        files = sorted(self.changes.values(), key=lambda f: (f["edits"], f["add"] + f["del"]), reverse=True)
        activity = [0] * 28
        tracks = {name: [0] * len(activity) for name in ("notes", "commands", "patches")}
        for stamp, event in self.events:
            slot = int((stamp - self.start) * len(activity) / max(1, updated - self.start))
            slot = max(0, min(len(activity) - 1, slot))
            activity[slot] += 1
            tracks[event][slot] += 1
        pictures, artifacts, seen = [], [], set()
        priority = {"result": 0, "review": 1, "input": 2}
        for role, raw, timestamp in sorted(self.candidates, key=lambda i: (priority[i[0]], -i[2])):
            if not raw or not isinstance(raw, str) or raw in seen:
                continue
            seen.add(raw)
            if role == "result" and not FILE.search(raw) and Path(raw).suffix.lower() in ARTIFACTS:
                artifact = project_file(raw, root, thread["cwd"])
                if artifact and artifact.suffix.lower() in ARTIFACTS and artifact not in seen:
                    seen.add(artifact)
                    token = key(thread["id"], self.uid, str(artifact))
                    locations[token] = (artifact, root)
                    artifacts.append(
                        {
                            "id": token,
                            "name": clean(artifact.name),
                            "relative": clean(artifact.relative_to(root).as_posix()),
                        }
                    )
                continue
            photo = Photo.find(raw, root, thread["cwd"])
            if not photo or photo.token in seen:
                continue
            seen.add(photo.token)
            photos[photo.token] = photo
            pictures.append(
                {"id": photo.token, "name": clean(photo.path.name), "role": role, "time": timestamp}
            )
        prioritize_cover(pictures, photos)
        thread_name = clean(thread["name"])
        request = self.requests[0]["text"] if self.requests else ""
        result = self.result
        title = title_for(request, result, thread_name, number == 1)
        points = highlights(result)
        note = self.notes[-1] if self.notes else None
        summary = flat(result) or (flat(note["text"]) if note else "") or flat(request)
        if points and state == "done":
            summary = "。".join(p.rstrip("。") for p in points[:2])
        if state == "running" and note:
            summary = flat(note["text"])
        step = next((i["text"] for i in self.steps if i["status"] in ("in_progress", "inProgress")), None)
        brief, digest = summarize(
            state=state,
            requests=self.requests,
            notes=self.notes,
            result=result,
            files=len(files),
            steps=self.steps,
            step=step,
        )
        task_id = key(thread["id"], self.uid)
        data = {
            "id": task_id,
            "thread": key(thread["id"]),
            "project": thread["project"],
            "number": number,
            "state": state,
            "title": title,
            "summary": shorten(summary, 235),
            "brief": brief,
            "hasResult": bool(result),
            "started": self.start,
            "updated": updated,
            "news": self.news(state, step, updated),
            "end": self.end or None,
            "duration": self.duration or max(0, self.end - self.start),
            "cover": pictures[0] if pictures else None,
            "imageCount": len(pictures),
            "files": len(files),
            "added": sum(f["add"] for f in files),
            "removed": sum(f["del"] for f in files),
            "messages": len(self.notes),
            "step": step,
            "commands": self.commands,
            "archived": thread.get("archived", False),
            "category": category(
                title, request[:130] + " " + thread["label"] + " " + thread_name[:44] + " " + result[:180]
            ),
            "activity": activity if self.events else [],
        }
        detail = {
            **data,
            "requests": self.requests,
            "notes": self.notes,
            "result": result,
            "activity": activity,
            "tracks": tracks,
            "highlights": points,
            "digest": digest,
            "changes": files,
            "images": pictures,
            "plan": self.steps,
            "artifacts": artifacts,
            "conversation": shorten(thread_name, 72),
            "model": clean(thread.get("model") or ""),
        }
        # A revision also covers edits to earlier progress messages.
        data["rev"] = key(json.dumps(detail, ensure_ascii=False))
        return data, detail
