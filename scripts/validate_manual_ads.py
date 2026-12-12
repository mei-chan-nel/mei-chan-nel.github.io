from __future__ import annotations

import json
import re
import sys
from datetime import date
from pathlib import Path

from update_sitemap import lecture_page_paths


ROOT = Path(__file__).resolve().parents[1]
APP_ROOT = ROOT.parent / "info1-quiz-app"
REPORT_PATH = ROOT / "docs" / "reports" / "manual-ads-validation.json"
ADSENSE_LOADER = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-6257644709224446"
MANUAL_LOADER = "manual-ads.js?v="


def require_target_loaders(path: Path, text: str, errors: list[str]) -> None:
    label = path.relative_to(path.parents[1]).as_posix()
    if text.count(ADSENSE_LOADER) != 1:
        errors.append(f"{label}: AdSense common loader must appear exactly once")
    if text.count(MANUAL_LOADER) != 1:
        errors.append(f"{label}: manual initializer must appear exactly once")
    if '<ins class="adsbygoogle"' in text or re.search(r'data-ad-slot="\d+"', text):
        errors.append(f"{label}: static HTML must not contain a fabricated or pre-initialized ad unit")


def main() -> int:
    errors: list[str] = []
    page_table: list[dict[str, object]] = []

    target_paths: set[Path] = set()

    video_paths = sorted(path for path in (ROOT / "archive").glob("*.html") if path.name != "index.html")
    if len(video_paths) != 50:
        errors.append(f"archive/: expected 50 individual video pages, found {len(video_paths)}")
    for path in video_paths:
        text = path.read_text(encoding="utf-8")
        target_paths.add(path.resolve())
        require_target_loaders(path, text, errors)
        count = text.count('<article class="video-question-card"')
        ad_count = text.count('data-manual-ad=')
        end_slot = re.search(
            r'</article>\s*</section>\s*<div [^>]*data-manual-ad="article" '
            r'data-ad-placement="video-end" hidden></div>\s*</div>\s*</main>', text
        )
        if ad_count != 1 or not end_slot:
            errors.append(f"archive/{path.name}: expected one ad inside the video article after the last question")
        page_table.append({
            "path": f"archive/{path.name}",
            "format": "in-article",
            "content_count": count,
            "ad_count": ad_count,
            "positions_after": [count] if end_slot else [],
        })

    for relative in lecture_page_paths(sections_only=True):
        path = ROOT / relative
        text = path.read_text(encoding="utf-8")
        target_paths.add(path.resolve())
        require_target_loaders(path, text, errors)
        if text.count('data-manual-ad=') != 1 or not re.search(
            r'<!-- lecture-body:end -->\s*<div [^>]*data-manual-ad="article" '
            r'data-ad-placement="lecture-section-end" hidden></div>\s*</section>', text
        ):
            errors.append(f"{relative}: expected one ad at the end of the lecture section")
        page_table.append({
            "path": relative,
            "format": "in-article",
            "content_count": 1,
            "ad_count": text.count('data-manual-ad='),
            "positions_after": ["lecture section"],
        })

    term_paths = sorted((ROOT / "terms").glob("*/index.html"))
    for path in term_paths:
        text = path.read_text(encoding="utf-8")
        target_paths.add(path.resolve())
        require_target_loaders(path, text, errors)
        ad_count = text.count('data-manual-ad=')
        article = text.partition('id="term-explanation"')[2]
        if ad_count != 1 or not re.search(
            r'</div>\s*<div [^>]*data-manual-ad="article" hidden></div>\s*</div>', article
        ):
            errors.append(f"{path.relative_to(ROOT)}: expected one ad inside the term article after the explanation")
        page_table.append({
            "path": path.relative_to(ROOT).as_posix(),
            "format": "in-article",
            "content_count": None,
            "ad_count": ad_count,
            "positions_after": ["term content"],
        })

    app_path = APP_ROOT / "app" / "index.html"
    app_text = app_path.read_text(encoding="utf-8")
    target_paths.add(app_path.resolve())
    require_target_loaders(app_path, app_text, errors)
    if app_text.count('data-manual-ad="display"') != 1:
        errors.append("app/index.html: expected exactly one display wrapper")
    try:
        if not (app_text.index("</main>") < app_text.index('data-ad-placement="after-app-main"') < app_text.index("<footer")):
            errors.append("app/index.html: display wrapper must be after main and before footer")
    except ValueError:
        errors.append("app/index.html: required main/ad/footer placement markers are missing")
    page_table.append({
        "path": "info1-quiz-app/app/index.html",
        "format": "responsive-display",
        "content_count": None,
        "ad_count": app_text.count('data-manual-ad="display"'),
        "positions_after": ["app main"],
    })

    questions_path = APP_ROOT / "questions" / "index.html"
    questions_text = questions_path.read_text(encoding="utf-8")
    target_paths.add(questions_path.resolve())
    require_target_loaders(questions_path, questions_text, errors)
    if questions_text.count('data-manual-ad="display"') != 1:
        errors.append("questions/index.html: expected exactly one display wrapper")
    try:
        controls_position = questions_text.index("data-tag-challenge-controls")
        ad_position = questions_text.index('data-ad-placement="after-tag-challenge-controls"')
        result_message_position = questions_text.index(
            'class="filter-message"',
            ad_position,
        )
        question_list_position = questions_text.index('class="filter-result-list"')
        if not (
            controls_position
            < ad_position
            < result_message_position
            < question_list_position
        ):
            errors.append("questions/index.html: display wrapper must be after random controls and before the question list")
    except ValueError:
        errors.append("questions/index.html: required controls/ad/list placement markers are missing")
    page_table.append({
        "path": "info1-quiz-app/questions/index.html",
        "format": "responsive-display",
        "content_count": len(re.findall(r'data-filter-question\b', questions_text)),
        "ad_count": questions_text.count('data-manual-ad="display"'),
        "positions_after": ["random-question controls"],
    })

    for relative, placement in (
        ("program-trace/index.html", "after-program-trace-main"),
        ("program-trace/run.html", "after-program-trace-main"),
        ("program-trace/studio/index.html", "after-program-studio-main"),
        ("program-trace/studio/share.html", "after-program-studio-main"),
        ("program-trace/studio/guide.html", "after-program-studio-guide-main"),
        ("lab/index.html", "after-interactive-lab-main"),
        ("lab/cpu-memory/index.html", "after-interactive-lab-main"),
        ("lab/os-work/index.html", "after-interactive-lab-main"),
        ("lab/crypto-communication/index.html", "after-interactive-lab-main"),
        ("lab/color-vision/index.html", "after-interactive-lab-main"),
        ("lab/thinking-tools/index.html", "after-interactive-lab-main"),
        ("lab/radix-conversion/index.html", "after-interactive-lab-main"),
        ("lab/digital-image/index.html", "after-interactive-lab-main"),
        ("lab/image-compression/index.html", "after-interactive-lab-main"),
        ("lab/digital-audio/index.html", "after-interactive-lab-main"),
        ("lab/logic-circuit/index.html", "after-interactive-lab-main"),
        ("lab/flowchart/index.html", "after-interactive-lab-main"),
        ("lab/packet-routing/index.html", "after-interactive-lab-main"),
        ("lab/relational-database/index.html", "after-interactive-lab-main"),
        ("lab/question-map/index.html", "after-interactive-lab-main"),
    ):
        trace_path = ROOT / relative
        trace_text = trace_path.read_text(encoding="utf-8")
        target_paths.add(trace_path.resolve())
        require_target_loaders(trace_path, trace_text, errors)
        if trace_text.count('data-manual-ad="display"') != 1:
            errors.append(f"{relative}: expected exactly one display wrapper")
        try:
            # Interactive content can contain its own section footer.
            if not (trace_text.index("</main>") < trace_text.index(f'data-ad-placement="{placement}"') < trace_text.index('<footer class="site-footer"')):
                errors.append(f"{relative}: display wrapper must be after main and before footer")
        except ValueError:
            errors.append(f"{relative}: required main/ad/footer placement markers are missing")
        page_table.append({
            "path": relative,
            "format": "responsive-display",
            "content_count": None,
            "ad_count": trace_text.count('data-manual-ad="display"'),
            "positions_after": ["interactive lab main" if relative.startswith("lab/") else "program trace main"],
        })

    for repository_root in (ROOT, APP_ROOT):
        for path in repository_root.rglob("*.html"):
            if path.resolve() in target_paths:
                continue
            text = path.read_text(encoding="utf-8", errors="ignore")
            forbidden = [
                token for token in (ADSENSE_LOADER, MANUAL_LOADER, 'data-manual-ad=', '<ins class="adsbygoogle"')
                if token in text
            ]
            if forbidden:
                errors.append(f"{path.relative_to(repository_root).as_posix()}: targetless page contains AdSense markers {forbidden}")

    manual_js_path = ROOT / "assets" / "manual-ads.js"
    manual_js = manual_js_path.read_text(encoding="utf-8")
    slot_configuration: dict[str, str | None] = {}
    for kind in ("display", "article"):
        match = re.search(rf'\b{kind}:\s*"([^"]+)"', manual_js)
        slot_configuration[kind] = match.group(1) if match else None
        if match is None:
            errors.append(f"assets/manual-ads.js: {kind} slot configuration is missing")

    placeholder_configuration = {
        "display": "REPLACE_WITH_DISPLAY_AD_SLOT",
        "article": "REPLACE_WITH_IN_ARTICLE_AD_SLOT",
    }
    placeholders = slot_configuration == placeholder_configuration
    configured = all(
        isinstance(value, str) and re.fullmatch(r"\d+", value)
        for value in slot_configuration.values()
    )
    if not placeholders and not configured:
        errors.append(
            "assets/manual-ads.js: display and article slots must both be placeholders "
            "or both be numeric AdSense slot IDs"
        )

    for marker in (
        'const SLOT_PATTERN = /^\\d+$/',
        'data-ad-status',
        'dataset.adInitialized',
        'DOMContentLoaded',
    ):
        if marker not in manual_js:
            errors.append(f"assets/manual-ads.js: required safety/configuration marker is missing: {marker}")
    unsupported_delivery_heuristics = (
        "setInterval",
        "setTimeout",
        "getBoundingClientRect",
        "offsetHeight",
    )
    if manual_js.count(".push({})") != 1 or any(
        marker in manual_js for marker in unsupported_delivery_heuristics
    ):
        errors.append(
            "assets/manual-ads.js: units must initialize once without a refresh loop, "
            "timer, or height-based delivery heuristic"
        )

    for css_path in (ROOT / "assets" / "site.css", ROOT / "LectureNote" / "lecture-note.css"):
        css = css_path.read_text(encoding="utf-8")
        for marker in (".manual-ad-slot[hidden]", 'ins.adsbygoogle[data-ad-status="unfilled"]', "margin: 40px auto"):
            if marker not in css:
                errors.append(f"{css_path.relative_to(ROOT)}: required manual-ad style is missing: {marker}")

    report = {
        "status": "pass" if not errors else "fail",
        "validated_on": date.today().isoformat(),
        "publisher_id": "ca-pub-6257644709224446",
        "slot_configuration": slot_configuration,
        "target_pages": len(page_table),
        "pages": page_table,
        "errors": errors,
    }
    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for error in errors:
        print(f"ERROR: {error}", file=sys.stderr)
    print(f"status={report['status']} target_pages={len(page_table)} errors={len(errors)}")
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
