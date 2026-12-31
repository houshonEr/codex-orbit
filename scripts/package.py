"""Build a Windows portable app and two explicit-allowlist archives. No session data."""

from __future__ import annotations

import argparse
import hashlib
import importlib.metadata
import json
import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path, PureWindowsPath

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / "build" / "orbit"
# Exercise a candidate while the currently installed Orbit.exe is still running.
OUT = BUILD / "candidate" if os.environ.get("ORBIT_STAGE") == "1" else ROOT / "release"
sys.path.insert(0, str(ROOT))
from server import VERSION  # noqa: E402 - make direct `python scripts/package.py` work

BINARY = "Orbit.exe"
TITLE = "Codex-Orbit"
WINZIP = f"{TITLE}-{VERSION}-windows-x64-lite.zip"
FULLZIP = f"{TITLE}-{VERSION}-windows-x64.zip"
SOURCEZIP = f"{TITLE}-{VERSION}-source.zip"
GUIDE = "图文教程.html"


def run(*args):
    subprocess.run(list(map(str, args)), cwd=ROOT, check=True)


def licenses():
    texts = []

    def add(title, path):
        body = Path(path).read_text(encoding="utf-8", errors="replace")
        texts.append("=" * 72 + "\n" + title + "\n" + "=" * 72 + "\n" + body.strip() + "\n")

    add("Python " + sys.version.split()[0], Path(sys.base_prefix) / "LICENSE.txt")
    for name in ("pillow", "qrcode", "colorama", "pyinstaller", "websockets"):
        dist = importlib.metadata.distribution(name)
        for part in dist.files or []:
            if "/licenses/" in part.as_posix() and part.name.lower().startswith(("license", "copying")):
                add(name + " " + dist.version, dist.locate_file(part))
    deps = json.loads((ROOT / "package-lock.json").read_text(encoding="utf8"))["packages"]
    for path, item in deps.items():
        if not path or item.get("dev") or item.get("devOptional"):
            continue
        folder = ROOT / path
        if not folder.resolve().is_relative_to((ROOT / "node_modules").resolve()):
            raise ValueError("Unexpected dependency location")
        for f in sorted(folder.iterdir()):
            if f.is_file() and f.name.lower().startswith(("license", "licence", "copying")):
                add(path.split("node_modules/")[-1] + " " + item["version"], f)
    (OUT / "THIRD_PARTY_NOTICES.txt").write_text("\n".join(texts), encoding="utf8")


def build():
    if sys.platform != "win32" or sys.maxsize <= 2**32:
        raise SystemExit("Use 64-bit Python for Windows.")
    run(shutil.which("npm.cmd") or "npm.cmd", "run", "build")
    from scripts.desktop import compile_bridge

    bridge = compile_bridge(BUILD)
    run("node", "scripts/icon.mjs")
    app_ver = tuple(int(n) for n in VERSION.split(".")) + (0,)
    version_file = BUILD / "version.txt"
    version_file.write_text(
        f"""VSVersionInfo(
      ffi=FixedFileInfo(filevers={app_ver}, prodvers={app_ver}, mask=0x3f, flags=0x0,
                        OS=0x40004, fileType=0x1, subtype=0x0, date=(0, 0)),
      kids=[StringFileInfo([StringTable('080404B0', [
        StringStruct('FileDescription', '星轨 · Codex 本地任务看板'),
        StringStruct('ProductName', '星轨 Orbit'),
        StringStruct('FileVersion', '{VERSION}'),
        StringStruct('InternalName', 'Orbit'),
        StringStruct('OriginalFilename', 'Orbit.exe'),
        StringStruct('ProductVersion', '{VERSION}')])]),
      VarFileInfo([VarStruct('Translation', [2052, 1200])])])""",
        encoding="utf8",
    )
    run(
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--onefile",
        "--windowed",
        "--noupx",
        "--name",
        "Orbit",
        "--icon",
        BUILD / "orbit.ico",
        "--version-file",
        version_file,
        "--workpath",
        BUILD / "temp",
        "--distpath",
        OUT,
        "--specpath",
        BUILD,
        "--add-binary",
        str(bridge) + os.pathsep + ".",
        "--add-data",
        str(ROOT / "web" / "dist") + os.pathsep + "web/dist",
        "--log-level",
        "WARN",
        ROOT / "orbit.py",
    )


def distribution_path(src: Path, dest: str) -> bool:
    """Limit both paths to the project tree even if an ancestor has a reserved name."""
    banned = {".local", ".venv", ".codex", "node_modules", ".git", "__pycache__", ".."}
    member = PureWindowsPath(dest)
    if member.anchor or member.as_posix() != dest or ":" in dest or not member.parts:
        return False
    try:
        relative = src.relative_to(ROOT)
        if not src.is_file() or src.resolve(strict=True) != src:
            return False
    except (OSError, RuntimeError, ValueError):
        return False
    return not any(p.casefold() in banned for p in (*relative.parts, *member.parts))


def pack(name, mapping):
    for dest, src in mapping.items():
        if not distribution_path(src, dest):
            raise RuntimeError("Invalid distribution path: " + str(src))
    target = OUT / name
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=7) as archive:
        for dest, src in sorted(mapping.items()):
            archive.write(src, "Codex-Orbit/" + dest)
    with zipfile.ZipFile(target, "r") as archive:
        assert archive.testzip() is None
        assert sorted(archive.namelist()) == sorted("Codex-Orbit/" + n for n in mapping)
    print(f"{name}  {len(mapping)} files  {target.stat().st_size / 1024 / 1024:.2f} MiB")


def archives(with_codex=False):
    licenses()
    notes = OUT / "使用说明.txt"
    notes.write_text((ROOT / "docs" / "quickstart.txt").read_text(encoding="utf8"), encoding="utf-8-sig")
    run("node", "scripts/guide.mjs", OUT / GUIDE)
    portable = {n: OUT / n for n in (BINARY, notes.name, GUIDE, "THIRD_PARTY_NOTICES.txt")}
    from scripts.installer import SETUP, build_installer
    from scripts.runtime import prepare

    runtime = prepare(BUILD) if with_codex else {}
    portable[SETUP] = build_installer(OUT, VERSION, portable, runtime, icon=BUILD / "orbit.ico")
    pack(WINZIP, portable)
    if with_codex:
        pack(FULLZIP, {**portable, **runtime})
    pack(SOURCEZIP, {name: ROOT / name for name in source_files()})
    checksums = []
    for name in ([FULLZIP] if with_codex else []) + [WINZIP, SOURCEZIP]:
        with (OUT / name).open("rb") as f:
            checksums.append(f"{hashlib.file_digest(f, 'sha256').hexdigest()}  {name}")
    (OUT / "SHA256SUMS.txt").write_text("\n".join(checksums) + "\n", encoding="utf-8")


def source_files() -> list[str]:
    """Shared allowlist for the source ZIP and the optional Git release review."""
    sources = [
        ".gitignore",
        ".gitattributes",
        "README.md",
        "requirements.txt",
        "requirements-build.txt",
        "package.json",
        "package-lock.json",
        "pyproject.toml",
        "orbit.py",
        "web/index.html",
        "web/vite.config.ts",
        "web/tsconfig.json",
        "docs/artwork.md",
        "docs/quickstart.txt",
        "docs/privacy.md",
        "docs/changes-0.2.0.md",
        "docs/changes-0.2.1.md",
        "docs/changes-0.3.0.md",
        "docs/changes-0.4.0.md",
        "docs/changes-0.5.0.md",
        "docs/changes-0.6.0.md",
        "docs/changes-0.7.0.md",
        "scripts/OrbitSetup.cs",
        "docs/changes-1.0.0.md",
        "docs/changes-1.1.0.md",
        "docs/changes-1.2.0.md",
        "docs/changes-1.3.0.md",
        "scripts/DesktopLink.cs",
        "docs/changes-1.8.0.md",
        "docs/autowide180.webp",
        "docs/autosave180.webp",
        "docs/autowatch180.webp",
        "docs/autochoose180.webp",
        "docs/autoready180.webp",
        "docs/autopause180.webp",
        "docs/changes-1.9.0.md",
        "docs/pickwide190.webp",
        "docs/picklist190.webp",
        "docs/pickconfirm190.webp",
        "docs/pickroute190.webp",
        "docs/pickready190.webp",
        "docs/pickother190.webp",
        "docs/changes-2.0.0.md",
        "docs/hubwide200.webp",
        "docs/hubtasks200.webp",
        "docs/hubfilter200.webp",
        "docs/hubselect200.webp",
        "docs/hubresume200.webp",
        "docs/hubgrant200.webp",
        "docs/changes-2.1.0.md",
        "docs/inboxwide210.webp",
        "docs/inboxphone210.webp",
        "docs/inboxreview210.webp",
        "docs/inboxinput210.webp",
        "docs/inboxstale210.webp",
        "docs/inboxjoin210.webp",
        "docs/changes-2.2.0.md",
        "docs/receiptwide220.webp",
        "docs/receiptphone220.webp",
        "docs/receiptconfirm220.webp",
        "docs/receiptunknown220.webp",
        "docs/receiptoffline220.webp",
        "docs/receiptrecheck220.webp",
        "docs/changes-2.3.0.md",
        "docs/policywide230.webp",
        "docs/policyphone230.webp",
        "docs/policyrenew230.webp",
        "docs/policyreduce230.webp",
        "docs/policyrevoke230.webp",
        "docs/policyresult230.webp",
        "docs/changes-2.4.0.md",
        "docs/deadlinewide240.webp",
        "docs/deadlinephone240.webp",
        "docs/deadlinequestion240.webp",
        "docs/deadlineanswer240.webp",
        "docs/deadlineexpired240.webp",
        "docs/deadlinehome240.webp",
        "docs/changes-2.5.0.md",
        "docs/readywide250.webp",
        "docs/readyphone250.webp",
        "docs/readysetup250.webp",
        "docs/readylock250.webp",
        "docs/readyfix250.webp",
        "docs/readyoffline250.webp",
        "docs/changes-2.6.0.md",
        "docs/pinwide260.webp",
        "docs/pinphone260.webp",
        "docs/pinfilter260.webp",
        "docs/pinlimit260.webp",
        "docs/pinconfirm260.webp",
        "docs/pinstale260.webp",
        "docs/peekwide260.webp",
        "docs/peekphone260.webp",
        "docs/peekstep260.webp",
        "docs/peeknight260.webp",
        "docs/peekexpired260.webp",
        "docs/changes-2.7.0.md",
        "docs/keepwide270.webp",
        "docs/keepmobile270.webp",
        "docs/keepconfirm270.webp",
        "docs/keepreturn270.webp",
        "docs/keepcontrol270.webp",
        "docs/keepcheck270.webp",
        "docs/changes-2.8.0.md",
        "docs/workwide280.webp",
        "docs/workphone280.webp",
        "docs/workentry280.webp",
        "docs/workqueue280.webp",
        "docs/workoffline280.webp",
        "docs/workinbox280.webp",
        "docs/changes-2.9.0.md",
        "docs/jumpwide290.webp",
        "docs/jumpstart290.webp",
        "docs/jumplist290.webp",
        "docs/jumprecent290.webp",
        "docs/jumppause290.webp",
        "docs/jumpreason290.webp",
        "docs/changes-3.0.0.md",
        "docs/focuswide300.webp",
        "docs/focusphone300.webp",
        "docs/focusapprove300.webp",
        "docs/focuspaused300.webp",
        "docs/focuscheck300.webp",
        "docs/focusblocked300.webp",
        "docs/startphone300.webp",
        "docs/startwide300.webp",
        "docs/changes-3.1.0.md",
        "docs/alongwide310.webp",
        "docs/alonggrant310.webp",
        "docs/alongreview310.webp",
        "docs/alongnight310.webp",
        "docs/alongstale310.webp",
        "docs/switchwide320.webp",
        "docs/switchphone320.webp",
        "docs/switchlist320.webp",
        "docs/switchhistory320.webp",
        "docs/switchlandscape320.webp",
        "docs/switchexpired320.webp",
        "docs/switchready330.webp",
        "docs/switchchecking330.webp",
        "docs/switchblocked330.webp",
        "docs/switchunknown330.webp",
        "docs/switchoffline330.webp",
        "docs/switchquick330.webp",
        "docs/awaywide340.webp",
        "docs/awaydelta340.webp",
        "docs/awaydone340.webp",
        "docs/awayphoto340.webp",
        "docs/awayfailed340.webp",
        "docs/awayresult340.webp",
        "docs/changes-3.2.0.md",
        "docs/learnwide350.webp",
        "docs/learnphone350.webp",
        "docs/learnsearch350.webp",
        "docs/learnlock350.webp",
        "docs/learncheck350.webp",
        "docs/learntrust350.webp",
        "docs/targetdesk360.webp",
        "docs/targetdetail360.webp",
        "docs/targetreview360.webp",
        "docs/targetpaused360.webp",
        "docs/targetblocked360.webp",
        "docs/targetreceipt360.webp",
        "docs/nextwide370.webp",
        "docs/nextphone370.webp",
        "docs/nextquestion370.webp",
        "docs/nextapproval370.webp",
        "docs/nextchanged370.webp",
        "docs/matrixwide380.webp",
        "docs/matrixphone380.webp",
        "docs/matrixchoice380.webp",
        "docs/matrixnight380.webp",
        "docs/matrixdetail380.webp",
        "docs/matrixoffline380.webp",
        "docs/changes-3.3.0.md",
        "docs/comparewide390.webp",
        "docs/compareentry390.webp",
        "docs/comparemoon390.webp",
        "docs/compareland390.webp",
        "docs/comparetide390.webp",
        "docs/comparecompact390.webp",
        "docs/listwide400.webp",
        "docs/listphone400.webp",
        "docs/listpinned400.webp",
        "docs/listproject400.webp",
        "docs/listfilter400.webp",
        "docs/listnight400.webp",
        "docs/syncslow410.webp",
        "docs/syncrestored410.webp",
        "docs/syncoffline410.webp",
        "docs/syncquick410.webp",
        "docs/syncswitch410.webp",
        "docs/progressentry420.webp",
        "docs/progressphone420.webp",
        "docs/progresscompact420.webp",
        "docs/progressdark420.webp",
        "docs/progressfilter420.webp",
        "docs/progresswide420.webp",
        "docs/changes-3.4.0.md",
        "docs/pinquick430.webp",
        "docs/pinwide430.webp",
        "docs/pinscope430.webp",
        "docs/pinback430.webp",
        "docs/pinrecent430.webp",
        "docs/pindark430.webp",
        "docs/draftwide440.webp",
        "docs/draftedit440.webp",
        "docs/draftsaved440.webp",
        "docs/draftback440.webp",
        "docs/draftprotect440.webp",
        "docs/draftpreview440.webp",
        "docs/threadwide450.webp",
        "docs/threadphone450.webp",
        "docs/threadnight450.webp",
        "docs/threadreview450.webp",
        "docs/threadblocked450.webp",
        "docs/threadchanged450.webp",
        "docs/expirywide460.webp",
        "docs/expiryphone460.webp",
        "docs/expirychange460.webp",
        "docs/expiryimpact460.webp",
        "docs/expirynight460.webp",
        "docs/changes-3.5.0.md",
        "docs/baselinelist470.webp",
        "docs/baselineearly470.webp",
        "docs/baselineland470.webp",
        "docs/baselinedesk470.webp",
        "docs/baselinewide470.webp",
        "docs/baselinedark470.webp",
        "docs/originphone480.webp",
        "docs/originwide480.webp",
        "docs/originproof480.webp",
        "docs/originround480.webp",
        "docs/originsame480.webp",
        "docs/originexpired480.webp",
        "docs/pairphone490.webp",
        "docs/pairsave490.webp",
        "docs/pairnight490.webp",
        "docs/pairmissing490.webp",
        "docs/pairrestored490.webp",
        "docs/pairshelf490.webp",
        "docs/changes-3.6.0.md",
        "docs/rightschange500.webp",
        "docs/rightsland500.webp",
        "docs/rightspause500.webp",
        "docs/rightsreturn500.webp",
        "docs/rightssame500.webp",
        "docs/watchchoose510.webp",
        "docs/watchwaiting510.webp",
        "docs/watchready510.webp",
        "docs/watchfiltered510.webp",
        "docs/watchnight510.webp",
        "docs/returnactive520.webp",
        "docs/returnphone520.webp",
        "docs/returndark520.webp",
        "docs/returnchanged520.webp",
        "docs/helpdesk530.webp",
        "docs/helpwait530.webp",
        "docs/helpdraft530.webp",
        "docs/helpreview530.webp",
        "docs/twinphone540.webp",
        "docs/twinsmall540.webp",
        "docs/twinwide540.webp",
        "docs/twinclear540.webp",
        "docs/runningphone550.webp",
        "docs/runningwide550.webp",
        "docs/runninglist550.webp",
        "docs/runningnight550.webp",
        "docs/runningempty550.webp",
        "docs/recentdesk560.webp",
        "docs/recentnight560.webp",
        "docs/recentphone560.webp",
        "docs/recentturns560.webp",
        "docs/changes-3.7.0.md",
        "docs/findwide570.webp",
        "docs/findphone570.webp",
        "docs/findsource570.webp",
        "docs/finddark570.webp",
        "docs/findretry570.webp",
        "docs/refinewide580.webp",
        "docs/refinephone580.webp",
        "docs/refinenight580.webp",
        "docs/refineinvalid580.webp",
        "docs/refinematches580.webp",
        "docs/historydesk590.webp",
        "docs/historyphone590.webp",
        "docs/historysmall590.webp",
        "docs/historyfiltered590.webp",
        "docs/versionwide600.webp",
        "docs/versionphone600.webp",
        "docs/versionpick600.webp",
        "docs/versionfound600.webp",
        "docs/versionempty600.webp",
        "docs/turnpairwide610.webp",
        "docs/turnpairphone610.webp",
        "docs/turnpairpicker610.webp",
        "docs/turnpairsearch610.webp",
        "docs/turnpairnight610.webp",
        "docs/fileturndesk620.webp",
        "docs/fileturnfilter620.webp",
        "docs/fileturnphone620.webp",
        "docs/fileturnsmall620.webp",
        "docs/changes-3.8.0.md",
        "docs/albumwide640.webp",
        "docs/albumphone640.webp",
        "docs/albumreview640.webp",
        "docs/albumdark640.webp",
        "docs/albumready640.webp",
        "docs/albumoffline640.webp",
        "docs/bookgrid630.webp",
        "docs/bookphone630.webp",
        "docs/booknight630.webp",
        "docs/changes-3.9.0.md",
        "docs/locatephone660.webp",
        "docs/locatefocus660.webp",
        "docs/locatenight660.webp",
        "docs/locatedesk660.webp",
        "docs/zoomwide670.webp",
        "docs/zoomentry670.webp",
        "docs/zoomphone670.webp",
        "docs/zoomdetail670.webp",
        "docs/zoomnight670.webp",
        "docs/identityequal680.webp",
        "docs/identitypaused680.webp",
        "docs/identityphone680.webp",
        "docs/identitywide680.webp",
        "docs/returncontrol690.webp",
        "docs/returngallery690.webp",
        "docs/changes-4.0.0.md",
        "docs/upgradeactive710.webp",
        "docs/upgradeclear710.webp",
        "docs/upgradenight710.webp",
        "docs/upgradestale710.webp",
        "docs/upgradeunknown710.webp",
        "docs/noticewide720.webp",
        "docs/noticephone720.webp",
        "docs/noticelater720.webp",
        "docs/noticecheck720.webp",
        "docs/changes-4.1.0.md",
        "docs/devicelist730.webp",
        "docs/devicemissing730.webp",
        "docs/devicenight730.webp",
        "docs/devicereview730.webp",
        "docs/entryhide740.webp",
        "docs/entryshow740.webp",
        "docs/entrycompact740.webp",
        "docs/entrydark740.webp",
        "docs/mobilechatgpt750.webp",
        "docs/mobiledevice750.webp",
        "docs/mobilelan750.webp",
        "docs/mobileunknown750.webp",
        "docs/changes-4.2.0.md",
        "docs/routewide760.webp",
        "docs/routephone760.webp",
        "docs/routenight760.webp",
        "docs/routeinbox760.webp",
        "docs/routework760.webp",
        "docs/changes-4.3.0.md",
        "docs/comparetray790.webp",
        "docs/comparereview790.webp",
        "docs/compareready790.webp",
        "docs/comparephone790.webp",
        "docs/comparenight790.webp",
        "docs/pairwide780.webp",
        "docs/paircut780.webp",
        "docs/pairnight780.webp",
        "docs/pairratio780.webp",
        "docs/changes-4.4.0.md",
        "docs/again810.webp",
        "docs/finished810.webp",
        "docs/returnwide810.webp",
        "docs/held800.webp",
        "docs/retrieve800.webp",
        "docs/changes-4.5.0.md",
        "docs/searchwide820.webp",
        "docs/searchmobile820.webp",
        "docs/searchland820.webp",
        "docs/heldphone830.webp",
        "docs/heldnight830.webp",
        "docs/heldnarrow830.webp",
        "docs/changes-4.6.0.md",
        "docs/batchwide850.webp",
        "docs/batchreview850.webp",
        "docs/batchnarrow850.webp",
        "docs/trustphone840.webp",
        "docs/trustnarrow840.webp",
        "docs/trustnight840.webp",
        "docs/changes-4.7.0.md",
        "docs/scopewide880.webp",
        "docs/scopephone880.webp",
        "docs/scopenight880.webp",
        "docs/attentionwide890.webp",
        "docs/attentionphone890.webp",
        "docs/attentionnight890.webp",
        "docs/ledgerwide900.webp",
        "docs/ledgerphone900.webp",
        "docs/ledgerfocus900.webp",
        "docs/guidewide870.webp",
        "docs/guidephone870.webp",
        "docs/guidelost870.webp",
        "docs/helpwide860.webp",
        "docs/helpphone860.webp",
        "docs/helpnight860.webp",
        "docs/changes-5.0.0.md",
        "docs/journeywide920.webp",
        "docs/journeyphone920.webp",
        "docs/journeyreturn920.webp",
        "docs/journeynight920.webp",
        "docs/titlewide930.webp",
        "docs/titlephone930.webp",
        "docs/titlenight930.webp",
        "docs/changes-5.1.0.md",
        "docs/newwide950.webp",
        "docs/newentry950.webp",
        "docs/newphone950.webp",
        "docs/newdark950.webp",
        "docs/newchain950.webp",
        "docs/changes-5.2.0.md",
        "docs/indexwide980.webp",
        "docs/deskwide980.webp",
        "docs/deskphone980.webp",
        "docs/albumgallery970.webp",
        "docs/albumchoice970.webp",
        "docs/albumorigin970.webp",
        "docs/changes-5.3.0.md",
        "docs/inboxwide991.webp",
        "docs/inboxphone991.webp",
        "docs/inboxfilter991.webp",
        "docs/reviewphone942.webp",
        "docs/reviewtext942.webp",
        "docs/controlpeer951.webp",
        "docs/lockpeer951.webp",
        "docs/trustpeer951.webp",
        "docs/collabpeer941.webp",
        "docs/relaypeer941.webp",
        "docs/reviewnarrow941.webp",
        "docs/sessionwide971.webp",
        "docs/sessionphone971.webp",
        "docs/sessionnight971.webp",
        "docs/readerwide952.webp",
        "docs/readerphone952.webp",
        "docs/readernight952.webp",
        "docs/taskshow962.webp",
        "docs/taskcompact962.webp",
        "docs/taskhidden962.webp",
        "docs/linkphone972.webp",
        "docs/linkoffline972.webp",
        "docs/linkinvalid972.webp",
        "docs/changes-5.4.0.md",
        "docs/draftnotice982.webp",
        "docs/draftrestore982.webp",
        "docs/draftdiscard982.webp",
        "docs/backrunning992.webp",
        "docs/backpaused992.webp",
        "docs/changes-5.5.0.md",
        "docs/checkoffline943.webp",
        "docs/checkstale943.webp",
        "docs/checkclosing943.webp",
        "docs/changes-1.7.0.md",
        "docs/trustwide170.webp",
        "docs/trustsave170.webp",
        "docs/trustdesk170.webp",
        "docs/trustphone170.webp",
        "docs/trustresume170.webp",
        "docs/trustactive170.webp",
        "docs/reveal170.webp",
        "docs/trustend170.webp",
        "docs/changes-1.6.0.md",
        "docs/lockgrant160.webp",
        "docs/lockdesk160.webp",
        "docs/lockphone160.webp",
        "docs/locksteer160.webp",
        "docs/lockapproval160.webp",
        "docs/lockrecover160.webp",
        "docs/lockhelp160.webp",
        "docs/changes-1.5.0.md",
        "docs/minimized150.webp",
        "docs/restore150.webp",
        "docs/locked150.webp",
        "docs/join150.webp",
        "docs/handoff150.webp",
        "docs/background150.webp",
        "docs/changes-1.4.0.md",
        "docs/desktop140.webp",
        "docs/connect140.webp",
        "docs/remote140.webp",
        "docs/permit140.webp",
        "docs/phone140.webp",
        "docs/steer140.webp",
        "docs/approval140.webp",
        "docs/recover140.webp",
        "docs/live130.webp",
        "docs/terminal130.webp",
        "docs/mobile-live130.webp",
        "docs/steer130.webp",
        "docs/recover130.webp",
        "docs/external130.webp",
        "docs/control120.webp",
        "docs/grant120.webp",
        "docs/compose120.webp",
        "docs/approve120.webp",
        "docs/queue120.webp",
        "docs/mobile-control120.webp",
        "docs/home120.webp",
        "docs/mobile-home120.webp",
        "docs/review120.webp",
        "docs/home110.webp",
        "docs/mobile-home110.webp",
        "docs/layout110.webp",
        "docs/signals110.webp",
        "docs/desk110.webp",
        "docs/mobile-desk110.webp",
        "docs/gallery110.webp",
        "docs/blend110.webp",
        "docs/mobile-gallery110.webp",
        "docs/access110.webp",
        "docs/markup110.webp",
        "docs/collab110.webp",
        "docs/mobile-collab110.webp",
        "docs/setup.webp",
        "docs/maintenance.webp",
        "docs/backup.webp",
        "docs/restore.webp",
        "docs/relay.webp",
        "docs/relay-enable.webp",
        "docs/mobile-relay.webp",
        "docs/mobile-preview.webp",
        "docs/mobile-answer.webp",
        "docs/mobile-result.webp",
        "docs/assistant.webp",
        "docs/mobile-assistant.webp",
        "docs/issues.webp",
        "docs/mobile-issues.webp",
        "docs/stage-report.webp",
        "docs/guide.md",
        "docs/development.md",
        "docs/account.webp",
        "docs/approval.webp",
        "docs/login.webp",
        "docs/overview.webp",
        "docs/timeline.webp",
        "docs/compare.webp",
        "docs/phone.webp",
        "docs/updates.webp",
        "docs/reply.webp",
        "docs/archive.webp",
        "docs/storage.webp",
        "docs/slider.webp",
        "docs/album.webp",
        "docs/versions.webp",
        "docs/mobile-compare.webp",
        "docs/projects.webp",
        "docs/profile.webp",
        "docs/mobile-projects.webp",
        "docs/mobile-night.webp",
        "docs/mobile-evolution.webp",
        "docs/files.webp",
        "docs/recap.webp",
        "docs/report.webp",
        "docs/milestones.webp",
    ]
    for pattern in [
        "server/*.py",
        "tests/*.py",
        "tests/*.mjs",
        "web/src/*.tsx",
        "web/src/*.ts",
        "web/src/*.css",
        "web/public/*.webp",
        "web/public/*.svg",
        "scripts/*.py",
        "scripts/*.mjs",
    ]:
        sources.extend(f.relative_to(ROOT).as_posix() for f in ROOT.glob(pattern))
    return sources


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--archives-only", action="store_true")
    parser.add_argument("--exe-only", action="store_true")
    parser.add_argument("--with-codex", action="store_true", help="Also build the standalone Windows ZIP")
    opts = parser.parse_args()
    BUILD.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(exist_ok=True)
    if not opts.archives_only:
        build()
    if not opts.exe_only:
        archives(opts.with_codex)
