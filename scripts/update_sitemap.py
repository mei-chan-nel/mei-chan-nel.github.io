from __future__ import annotations

import argparse
import json
from pathlib import Path
from normalize_site_metadata import normalize_tree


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


def read_portal_urls() -> list[str]:
    paths = [
        "index.html",
        "study-guide.html",
        "data-transfer/index.html",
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
    for relative in paths:
        if not isinstance(relative, str) or not relative:
            raise ValueError(f"Invalid portal path in {report_path}: {relative!r}")
        if not (ROOT / relative).is_file():
            raise ValueError(f"Public portal path does not exist: {relative}")
    return [public_url(path) for path in dict.fromkeys(paths)]


def read_app_urls(app_root: Path) -> list[str]:
    report_path = app_root / "docs" / "reports" / "question-library-build.json"
    if not report_path.is_file():
        raise ValueError(f"Question-library build report not found: {report_path}")
    report = json.loads(report_path.read_text(encoding="utf-8"))
    paths = [*report.get("learning_pages", []), report.get("related_app_page", "")]
    if not paths or any(not isinstance(path, str) or not path for path in paths):
        raise ValueError(f"Invalid public page list in {report_path}")
    for relative in paths:
        target = app_root / relative
        if target.is_dir():
            target = target / "index.html"
        if not target.is_file():
            raise ValueError(f"Public app path does not exist: {relative}")
    return [app_public_url(relative) for relative in paths]


def main() -> int:
    parser = argparse.ArgumentParser(description="Merge the portal and app sitemaps.")
    parser.add_argument("--app-root", type=Path, default=DEFAULT_APP_ROOT)
    args = parser.parse_args()
    app_root = args.app_root.resolve()
    if not app_root.is_dir():
        raise SystemExit(f"App repository not found: {app_root}")

    portal_urls = read_portal_urls()
    urls = list(dict.fromkeys([*portal_urls, *read_app_urls(app_root)]))
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        *(f"  <url><loc>{url}</loc></url>" for url in urls),
        "</urlset>",
        "",
    ]
    OUTPUT_PATH.write_text("\n".join(lines), encoding="utf-8")
    normalized_pages = normalize_tree(ROOT)
    normalized_pages.extend(normalize_tree(app_root))
    print(
        f"portal_urls={len(portal_urls)} app_urls={len(urls) - len(portal_urls)} "
        f"total={len(urls)} normalized_pages={len(normalized_pages)}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
