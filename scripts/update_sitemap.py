from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import subprocess
from normalize_site_metadata import normalize_paths, normalize_tree


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_APP_ROOT = ROOT.parent / "info1-quiz-app"
OUTPUT_PATH = ROOT / "sitemap.xml"
SITE_ORIGIN = "https://mei-chan-nel.com/"


def public_url(relative: str) -> str:
    if relative == "index.html":
        return SITE_ORIGIN
    if relative.endswith("/index.html"):
        return f"{SITE_ORIGIN}{relative.removesuffix('index.html')}"
    return f"{SITE_ORIGIN}{relative}"


def app_public_url(relative: str) -> str:
    if relative == "index.html":
        relative = ""
    elif relative.endswith("/index.html"):
        relative = relative.removesuffix("index.html")
    return f"{SITE_ORIGIN}info1-quiz-app/{relative}"


def lecture_page_paths(*, sections_only: bool = False) -> list[str]:
    fields = json.loads((ROOT / "LectureNote" / "sections.json").read_text(encoding="utf-8"))
    section_paths = [f"LectureNote/{section['id']}.html" for field in fields.values() for section in field["sections"]]
    if sections_only:
        return section_paths
    return ["LectureNote/index.html", *(f"LectureNote/{field}.html" for field in fields), *section_paths]


def read_portal_url_paths() -> list[tuple[str, Path]]:
    paths = [
        "index.html",
        "study-guide.html",
        "data-sync/index.html",
        "about.html",
        "privacy.html",
        "sitemap.html",
        "terms/index.html",
        "books/index.html",
        *lecture_page_paths(),
        "program-trace/index.html",
        "mock-exams/index.html",
        "program-trace/studio/index.html",
        "program-trace/studio/guide.html",
        "lab/index.html", "lab/cpu-memory/index.html", "lab/os-work/index.html", "lab/crypto-communication/index.html",
        "lab/color-vision/index.html",
        "lab/thinking-tools/index.html",
        "lab/radix-conversion/index.html",
        "lab/digital-image/index.html", "lab/image-compression/index.html",
        "lab/digital-audio/index.html",
        "lab/logic-circuit/index.html",
        "lab/flowchart/index.html", "lab/packet-routing/index.html",
        "lab/relational-database/index.html", "lab/question-map/index.html",
    ]
    paths.extend(path.relative_to(ROOT).as_posix() for path in sorted((ROOT / "lab" / "statistics").glob("**/index.html")) if path.parent.name not in {"lorenz", "summary", "probability"})
    report_path = ROOT / "docs" / "video-library-build.json"
    if not report_path.is_file():
        raise ValueError(f"Video-library build report not found: {report_path}")
    report = json.loads(report_path.read_text(encoding="utf-8"))
    paths.extend(report.get("learning_pages", []))
    paths.extend(
        path.relative_to(ROOT).as_posix()
        for path in sorted((ROOT / "terms").glob("*/index.html"))
    )
    entries: list[tuple[str, Path]] = []
    for relative in dict.fromkeys(paths):
        if not isinstance(relative, str) or not relative:
            raise ValueError(f"Invalid portal path in {report_path}: {relative!r}")
        target = ROOT / relative
        if not target.is_file():
            raise ValueError(f"Public portal path does not exist: {relative}")
        entries.append((public_url(relative), target))
    return entries


def read_portal_urls() -> list[str]:
    return [url for url, _ in read_portal_url_paths()]


def read_app_url_paths(app_root: Path) -> list[tuple[str, Path]]:
    report_path = app_root / "docs" / "reports" / "question-library-build.json"
    if not report_path.is_file():
        raise ValueError(f"Question-library build report not found: {report_path}")
    report = json.loads(report_path.read_text(encoding="utf-8"))
    paths = [*report.get("learning_pages", []), report.get("related_app_page", "")]
    if not paths or any(not isinstance(path, str) or not path for path in paths):
        raise ValueError(f"Invalid public page list in {report_path}")
    entries: list[tuple[str, Path]] = []
    for relative in dict.fromkeys(paths):
        target = app_root / relative
        if target.is_dir():
            target = target / "index.html"
        if not target.is_file():
            raise ValueError(f"Public app path does not exist: {relative}")
        entries.append((app_public_url(relative), target))
    return entries


def read_app_urls(app_root: Path) -> list[str]:
    return [url for url, _ in read_app_url_paths(app_root)]


def build_git_lastmod_index(repo_root: Path) -> tuple[set[str], dict[str, str]]:
    dirty: set[str] = set()
    committed: dict[str, str] = {}
    try:
        status_proc = subprocess.run(
            ["git", "status", "--porcelain", "-z"],
            cwd=repo_root,
            capture_output=True,
            check=True,
        )
        tokens = status_proc.stdout.decode("utf-8", errors="replace").split("\0")
        idx = 0
        while idx < len(tokens):
            entry = tokens[idx]
            idx += 1
            if len(entry) < 4:
                continue
            code = entry[:2]
            rel_path = entry[3:]
            dirty.add(rel_path)
            if "R" in code or "C" in code:
                if idx < len(tokens):
                    dirty.add(tokens[idx])
                    idx += 1
    except Exception:
        pass
    try:
        log_proc = subprocess.run(
            ["git", "log", "--format=COMMIT:%cs", "--name-only"],
            cwd=repo_root,
            capture_output=True,
            text=True,
            check=True,
        )
        current_date = ""
        for line in log_proc.stdout.splitlines():
            if line.startswith("COMMIT:"):
                current_date = line.removeprefix("COMMIT:").strip()
            elif line and current_date and line not in committed:
                committed[line] = current_date
    except Exception:
        pass
    return dirty, committed


def resolve_lastmod(target: Path, repo_root: Path, dirty: set[str], committed: dict[str, str]) -> str:
    rel = target.resolve().relative_to(repo_root.resolve()).as_posix()
    if rel not in dirty and rel in committed:
        return committed[rel]
    mtime = target.stat().st_mtime
    return datetime.fromtimestamp(mtime, tz=timezone.utc).strftime("%Y-%m-%d")


def main() -> int:
    parser = argparse.ArgumentParser(description="Merge the portal and app sitemaps.")
    parser.add_argument("--app-root", type=Path, default=DEFAULT_APP_ROOT)
    args = parser.parse_args()
    app_root = args.app_root.resolve()
    if not app_root.is_dir():
        raise SystemExit(f"App repository not found: {app_root}")

    normalized_pages = normalize_paths(
        path
        for path in ROOT.rglob("*.html")
        if not path.is_relative_to(ROOT / "mock-exams" / "exams")
    )
    normalized_pages.extend(normalize_tree(app_root))

    portal_entries = read_portal_url_paths()
    app_entries = read_app_url_paths(app_root)

    portal_dirty, portal_committed = build_git_lastmod_index(ROOT)
    app_dirty, app_committed = build_git_lastmod_index(app_root)

    url_rows: list[tuple[str, str]] = []
    seen: set[str] = set()
    for url, path in portal_entries:
        if url in seen:
            continue
        seen.add(url)
        url_rows.append((url, resolve_lastmod(path, ROOT, portal_dirty, portal_committed)))
    portal_count = len(url_rows)
    for url, path in app_entries:
        if url in seen:
            continue
        seen.add(url)
        url_rows.append((url, resolve_lastmod(path, app_root, app_dirty, app_committed)))

    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        *(f"  <url><loc>{url}</loc><lastmod>{lastmod}</lastmod></url>" for url, lastmod in url_rows),
        "</urlset>",
        "",
    ]
    OUTPUT_PATH.write_text("\n".join(lines), encoding="utf-8")
    print(
        f"portal_urls={portal_count} app_urls={len(url_rows) - portal_count} "
        f"total={len(url_rows)} normalized_pages={len(normalized_pages)}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
