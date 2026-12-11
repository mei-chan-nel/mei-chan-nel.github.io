from __future__ import annotations

import argparse
import json
import re
import sys
import xml.etree.ElementTree as ET
from collections import Counter
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit

from generate_term_guides import DEFAULT_TAG_LIST_PATH, TermMetaParser, read_tag_list
from update_sitemap import lecture_page_paths


ROOT = Path(__file__).resolve().parents[1]
APP_ROOT = ROOT.parent / "info1-quiz-app"
REPORT_PATH = ROOT / "docs" / "reports" / "portal-validation.json"
SITE_ORIGIN = "https://mei-chan-nel.com/"
EXPECTED_FIELD_GENRES = {
    "information-society": ["information-society-morals", "information-society-intellectual-property"],
    "information-design": ["information-design-communication", "information-design-web", "information-design-organization"],
    "digital": ["digital-calculation", "digital-logic-circuits", "digital-data", "digital-computers"],
    "network": ["network-fundamentals", "network-protocols", "network-security", "network-information-systems", "network-databases", "network-safety"],
    "programming": ["programming-variables-arrays", "programming-branches", "programming-loops", "programming-search-sort", "programming-functions", "programming-simulation"],
}
EXPECTED_GENRE_NUMBERS = {
    "information-society-morals": list(range(1, 8)),
    "information-society-intellectual-property": list(range(8, 33)),
    "information-design-communication": list(range(33, 42)),
    "information-design-web": list(range(42, 51)),
    "information-design-organization": list(range(51, 66)),
    "digital-calculation": list(range(66, 90)) + list(range(123, 126)),
    "digital-logic-circuits": list(range(90, 96)),
    "digital-data": list(range(96, 105)),
    "digital-computers": list(range(105, 123)),
    "network-fundamentals": list(range(126, 161)),
    "network-protocols": list(range(161, 176)),
    "network-security": list(range(176, 184)),
    "network-information-systems": list(range(184, 195)),
    "network-databases": list(range(195, 209)),
    "network-safety": list(range(209, 231)),
    "programming-variables-arrays": list(range(231, 252)),
    "programming-branches": list(range(252, 270)),
    "programming-loops": list(range(270, 310)),
    "programming-search-sort": list(range(310, 318)),
    "programming-functions": list(range(318, 323)),
    "programming-simulation": list(range(323, 331)),
}


class PageParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title = ""
        self._in_title = False
        self.h1_count = 0
        self.canonical = ""
        self.og_url = ""
        self.description = ""
        self.robots = ""
        self.links: list[str] = []
        self.json_ld: list[str] = []
        self._json_ld_depth = 0
        self._json_ld_parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = dict(attrs)
        if tag == "title":
            self._in_title = True
        elif tag == "h1":
            self.h1_count += 1
        elif tag == "meta" and values.get("name") == "description":
            self.description = values.get("content") or ""
        elif tag == "meta" and values.get("name") == "robots":
            self.robots = values.get("content") or ""
        elif tag == "meta" and values.get("property") == "og:url":
            self.og_url = values.get("content") or ""
        elif tag == "link" and values.get("rel") == "canonical":
            self.canonical = values.get("href") or ""
        elif tag == "a" and values.get("href"):
            self.links.append(values["href"] or "")
        elif tag == "script" and (values.get("type") or "").lower() == "application/ld+json":
            self._json_ld_depth = 1
            self._json_ld_parts = []
        elif self._json_ld_depth:
            self._json_ld_depth += 1

    def handle_endtag(self, tag: str) -> None:
        if tag == "title":
            self._in_title = False
        if self._json_ld_depth:
            self._json_ld_depth -= 1
            if self._json_ld_depth == 0:
                self.json_ld.append("".join(self._json_ld_parts).strip())

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self.title += data
        if self._json_ld_depth:
            self._json_ld_parts.append(data)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Validate the Study Atlas portal and generated video curriculum.")
    parser.add_argument("--app-root", type=Path, default=APP_ROOT)
    return parser.parse_args()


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


def flatten_video_questions(data: dict) -> dict[int, dict]:
    flattened: dict[int, dict] = {}
    for section in data.get("sections", []):
        for question in section.get("questions", []):
            number = int(question.get("number", 0))
            if number in flattened:
                raise ValueError(f"duplicate video question number: {number}")
            flattened[number] = question
    return flattened


def local_target(source: Path, href: str, app_root: Path) -> Path | None:
    parts = urlsplit(href)
    if parts.scheme or parts.netloc or href.startswith(("mailto:", "tel:", "javascript:")):
        return None
    path_parts = parts.path.split("/")
    if "info1-quiz-app" in path_parts:
        app_index = path_parts.index("info1-quiz-app")
        target = app_root / "/".join(path_parts[app_index + 1:])
    elif parts.path.startswith("/info1-quiz-app/"):
        target = app_root / parts.path.removeprefix("/info1-quiz-app/")
    elif parts.path.startswith("/"):
        target = ROOT / parts.path.lstrip("/")
    else:
        target = source.parent / parts.path
    target = target.resolve()
    if target.is_dir():
        target /= "index.html"
    return target


def check_metadata(path: Path, text: str, errors: list[str]) -> PageParser:
    parser = PageParser()
    parser.feed(text)
    relative = path.relative_to(ROOT).as_posix()
    # 一覧と実行画面を切り替えるトレースには、各画面に主見出しがある。
    is_trace = relative in {"program-trace/index.html", "program-trace/run.html"}
    expected_headings = 2 if is_trace else 1
    if not parser.title or not parser.description or parser.h1_count != expected_headings:
        errors.append(f"{relative}: title, description, and {expected_headings} h1 heading(s) are required")
    if is_trace:
        if not re.search(r'<section id="runner-view"[^>]*\bhidden>', text):
            errors.append(f"{relative}: the runner heading must initially be hidden")
        robots = {value.strip().lower() for value in parser.robots.split(",")}
        if relative == "program-trace/run.html":
            if not {"noindex", "follow"} <= robots or robots & {"index", "nofollow"}:
                errors.append(f"{relative}: execution HTML must be noindex, follow before JavaScript runs")
        elif not {"index", "follow"} <= robots or robots & {"noindex", "nofollow"}:
            errors.append(f"{relative}: the trace library must allow indexing and following links")
    if relative == "program-trace/studio/share.html":
        robots = {value.strip().lower() for value in parser.robots.split(",")}
        if not {"noindex", "follow"} <= robots or robots & {"index", "nofollow"}:
            errors.append(f"{relative}: shared execution entry must be noindex, follow")
    expected = public_url(relative)
    if parser.canonical != expected or parser.og_url != expected:
        errors.append(f"{relative}: canonical/og:url must be {expected}")
    if urlsplit(parser.canonical).query or urlsplit(parser.canonical).fragment:
        errors.append(f"{relative}: canonical must not include query or fragment")
    if not parser.json_ld:
        errors.append(f"{relative}: JSON-LD is missing")
    has_breadcrumb = False
    for block in parser.json_ld:
        try:
            value = json.loads(block)
        except json.JSONDecodeError as exc:
            errors.append(f"{relative}: invalid JSON-LD: {exc}")
            continue
        values = value if isinstance(value, list) else [value]
        for item in values:
            if isinstance(item, dict) and item.get("@type") == "BreadcrumbList":
                has_breadcrumb = True
    if not has_breadcrumb:
        errors.append(f"{relative}: BreadcrumbList JSON-LD is missing")
    return parser


def read_term_meta_from_html(text: str) -> str:
    parser = TermMetaParser()
    parser.feed(text)
    return parser.values.get("study-atlas-term-tag", "").strip()


def read_term_index_entries(text: str) -> list[tuple[str, str, str]]:
    entries: list[tuple[str, str, str]] = []
    item_pattern = re.compile(
        r'<li class="term-list-item ([^"]+)">(.*?)</li>',
        flags=re.DOTALL,
    )
    for kind, content in item_pattern.findall(text):
        link_match = re.search(r'<a href="([^"]+)">(.*?)</a>', content, flags=re.DOTALL)
        if link_match:
            href, label = link_match.groups()
        else:
            href, label = "", ""
        label = unescape(re.sub(r"<[^>]+>", "", label)).strip()
        entries.append((kind, label, href))
    return entries


def main() -> int:
    global APP_ROOT
    args = parse_args()
    APP_ROOT = args.app_root.expanduser().resolve()
    errors: list[str] = []
    warnings: list[str] = []

    curriculum_path = ROOT / "data" / "video-curriculum.json"
    video_data_path = ROOT / "data" / "video-questions.json"
    try:
        curriculum = json.loads(curriculum_path.read_text(encoding="utf-8"))
        video_data = json.loads(video_data_path.read_text(encoding="utf-8"))
        video_questions = flatten_video_questions(video_data)
    except (OSError, json.JSONDecodeError, ValueError) as exc:
        errors.append(f"video data could not be loaded: {exc}")
        curriculum = {}
        video_data = {}
        video_questions = {}

    if len(video_questions) != 330 or set(video_questions) != set(range(1, 331)):
        errors.append("video data must contain Q1-Q330 exactly once")
    if video_data.get("content_policy") != "問題・答え・対応動画のみ。解説本文は収録しない。":
        errors.append("video data content policy must exclude keyword fields and explanation text")
    if any("keywords" in question for question in video_questions.values()):
        errors.append("video data still contains obsolete keyword fields")

    fields = curriculum.get("fields", []) if isinstance(curriculum, dict) else []
    genres = [genre for field in fields for genre in field.get("genres", [])]
    field_counts = {field.get("id"): sum(len(genre.get("numbers", [])) for genre in field.get("genres", [])) for field in fields}
    field_ids = [field.get("id") for field in fields]
    if field_ids != list(EXPECTED_FIELD_GENRES):
        errors.append(f"video curriculum field IDs/order are incorrect: {field_ids}")
    for field in fields:
        field_id = field.get("id")
        if field_id not in EXPECTED_FIELD_GENRES:
            continue
        genre_ids = [genre.get("id") for genre in field.get("genres", [])]
        if genre_ids != EXPECTED_FIELD_GENRES[field_id]:
            errors.append(f"video curriculum genre IDs/order are incorrect for {field_id}: {genre_ids}")
    for genre in genres:
        genre_id = genre.get("id")
        expected_numbers = EXPECTED_GENRE_NUMBERS.get(genre_id)
        if expected_numbers is None or genre.get("numbers") != expected_numbers:
            errors.append(f"video curriculum numbers are incorrect for {genre_id}: {genre.get('numbers')}")
    if len(fields) != 5 or field_counts != {"information-society": 32, "information-design": 33, "digital": 60, "network": 105, "programming": 100}:
        errors.append(f"video curriculum field counts are incorrect: {field_counts}")
    if len(genres) != 21 or len({genre.get("id") for genre in genres}) != 21:
        errors.append("video curriculum must contain 21 unique genres")
    normal_numbers = [number for genre in genres for number in genre.get("numbers", [])]
    if sorted(normal_numbers) != list(range(1, 331)) or len(normal_numbers) != len(set(normal_numbers)):
        errors.append("normal video genres must cover Q1-Q330 exactly once")
    expected_course = [231, 233, 235, 236, 241, 242, 248, 252, 255, 260, 263, 265, 270, 272, 276, 278, 281, 282, 285, 292, 301, 310, 315, 318, 324, 325, 330]
    courses = curriculum.get("courses", []) if isinstance(curriculum, dict) else []
    course_numbers = courses[0].get("numbers", []) if courses else []
    if course_numbers != expected_course or len(set(course_numbers)) != 27 or any(number not in video_questions for number in course_numbers):
        errors.append("programming shortest course numbers/order are incorrect")

    archive_dir = ROOT / "archive"
    archive_html = sorted(path.name for path in archive_dir.glob("*.html"))
    expected_archive_html = sorted(["index.html", "programming-shortest-course.html", *(f"{genre['id']}.html" for genre in genres)])
    if archive_html != expected_archive_html:
        errors.append(f"archive HTML set is incorrect: {archive_html}")
    if (archive_dir / "keywords.html").exists() or (ROOT / "assets" / "video-filter.js").exists() or (ROOT / "scripts" / "rebuild_video_keywords.py").exists() or (ROOT / "docs" / "video-keyword-audit.json").exists():
        errors.append("obsolete video keyword files remain")
    if (ROOT / "docs" / "portal-validation.json").exists():
        errors.append("obsolete docs/portal-validation.json remains; use docs/reports/portal-validation.json")
    genre_counts = {genre["id"]: len(genre.get("numbers", [])) for genre in genres}
    genre_field_ids = {
        genre.get("id"): field.get("id")
        for field in fields
        for genre in field.get("genres", [])
    }
    rendered_normal: list[int] = []
    trace_link_count = 0
    flowchart_link_count = 0

    def validate_trace_links(text: str, page_id: str) -> None:
        nonlocal trace_link_count, flowchart_link_count
        if f'data-video-article="{page_id}"' not in text:
            errors.append(f'archive/{page_id}.html: data-video-article wrapper is missing')
        if 'assets/video-embeds.js?v=' not in text or 'assets/video-reader.js?v=' not in text:
            errors.append(f'archive/{page_id}.html: video embed or reader script is missing')
        if 'class="video-trigger"' in text or '解説動画を表示' in text:
            errors.append(f'archive/{page_id}.html: obsolete video trigger button remains')
        for raw_number, card in re.findall(r'<article class="video-question-card" id="q-(\d+)">([\s\S]*?)</article>', text):
            number = int(raw_number)
            expected_videos = [str(video["id"]) for video in video_questions.get(number, {}).get("videos", [])]
            panel_match = re.search(r'<details class="video-answer-panel">([\s\S]*?)</details>', card)
            if not panel_match:
                errors.append(f'archive/{page_id}.html Q{number}: answer panel is missing')
            else:
                panel_html = panel_match.group(1)
                if not re.search(r'class="video-explanation-row"[\s\S]*class="video-answer-videos" hidden', panel_html):
                    errors.append(f'archive/{page_id}.html Q{number}: answer panel must place videos after the explanation')
                frame_ids = re.findall(r'<div class="video-frame" id="video-\d+-\d+" data-video-id="([^"]+)"[^>]*\bhidden\b', panel_html)
                if frame_ids != expected_videos:
                    errors.append(f'archive/{page_id}.html Q{number}: answer panel videos {frame_ids} do not match {expected_videos}')
            links = re.findall(r'<a class="program-trace-link" href="([^"]+)">実行する</a>', card)
            expected = [f'../program-trace/run.html?from={page_id}#video-q-{number}'] if number >= 231 else []
            if links != expected:
                errors.append(f'archive/{page_id}.html Q{number}: trace link is missing or incorrect')
            if expected and not re.search(r'<div class="video-question-tools"><div class="video-action-row">\s*<a class="program-trace-link"', card):
                errors.append(f'archive/{page_id}.html Q{number}: trace link must sit inside video-question-tools')
            if not expected and 'class="video-question-tools"' in card:
                errors.append(f'archive/{page_id}.html Q{number}: non-programming question must not have empty video-question-tools')
            trace_link_count += len(links)
            flow_links = re.findall(r'<a class="program-flowchart-link program-trace-link" href="([^"]+)">フローチャートで表示する</a>', card)
            flow_expected = [f'../lab/flowchart/?from={page_id}&amp;question=video-q-{number}#run'] if expected else []
            if flow_links != flow_expected:
                errors.append(f'archive/{page_id}.html Q{number}: flowchart link is missing or incorrect')
            if expected and not re.search(r'>実行する</a>\s*<a class="program-flowchart-link program-trace-link"', card):
                errors.append(f'archive/{page_id}.html Q{number}: flowchart link must follow the trace link')
            flowchart_link_count += len(flow_links)

    for genre in genres:
        path = archive_dir / f"{genre['id']}.html"
        text = path.read_text(encoding="utf-8") if path.is_file() else ""
        validate_trace_links(text, str(genre['id']))
        ids = [int(value) for value in re.findall(r'<article class="video-question-card" id="q-(\d+)"', text)]
        if ids != genre.get("numbers", []):
            errors.append(f"archive/{genre['id']}.html: question order/count does not match curriculum")
        html_ids = re.findall(r'(?:^|\s)id="([^"]+)"', text)
        if len(html_ids) != len(set(html_ids)):
            errors.append(f"archive/{genre['id']}.html: duplicate HTML IDs remain")
        rendered_normal.extend(ids)
        if "video-genre-back-link" not in text:
            errors.append(f"archive/{genre['id']}.html: the standalone 一覧へ link is missing")
        top_heading = '<h2 id="genre-navigation-top-heading">テーマ</h2>'
        bottom_heading = '<h2 id="genre-navigation-bottom-heading">分野</h2>'
        if top_heading not in text or bottom_heading not in text:
            errors.append(f"archive/{genre['id']}.html: theme/field navigation headings are incorrect")
        has_course_link = 'class="video-genre-course-link"' in text
        if genre_field_ids.get(genre.get("id")) == "programming" and not has_course_link:
            errors.append(f"archive/{genre['id']}.html: programming shortest-course link is missing")
        if genre_field_ids.get(genre.get("id")) != "programming" and has_course_link:
            errors.append(f"archive/{genre['id']}.html: non-programming page has a shortest-course link")
        if any(marker in text for marker in ("video-question-jump", "問題番号", "ジャンルを移動", "一覧へ戻る", "page-direction", "前後のジャンル", "archive-field-hero")):
            errors.append(f"archive/{genre['id']}.html: obsolete video navigation or hero markup remains")
        if "video-keywords" in text or "keyword-link" in text or "keywords.html" in text:
            errors.append(f"archive/{genre['id']}.html: obsolete keyword markup remains")
    if sorted(rendered_normal) != list(range(1, 331)) or len(rendered_normal) != len(set(rendered_normal)):
        errors.append("rendered normal video pages do not cover Q1-Q330 exactly once")
    course_text = (archive_dir / "programming-shortest-course.html").read_text(encoding="utf-8") if (archive_dir / "programming-shortest-course.html").is_file() else ""
    validate_trace_links(course_text, 'programming-shortest-course')
    if trace_link_count != 127:
        errors.append(f'video pages must contain 127 trace links, got {trace_link_count}')
    if flowchart_link_count != 127:
        errors.append(f'video pages must contain 127 flowchart links, got {flowchart_link_count}')
    course_rendered = [int(value) for value in re.findall(r'<article class="video-question-card" id="q-(\d+)"', course_text)]
    if course_rendered != expected_course:
        errors.append("programming-shortest-course.html: rendered order does not match the 27-question course")
    course_html_ids = re.findall(r'(?:^|\s)id="([^"]+)"', course_text)
    if len(course_html_ids) != len(set(course_html_ids)):
        errors.append("programming-shortest-course.html: duplicate HTML IDs remain")
    if "video-genre-back-link" not in course_text or '<h2 id="course-navigation-heading">テーマ</h2>' not in course_text or 'class="video-genre-course-link"' not in course_text or any(marker in course_text for marker in ("video-question-jump", "問題番号", "一覧へ戻る", "page-direction", "前後のジャンル", "archive-field-hero")):
        errors.append("programming-shortest-course.html: obsolete video navigation or hero markup remains")

    report_path = ROOT / "docs" / "video-library-build.json"
    report = json.loads(report_path.read_text(encoding="utf-8")) if report_path.is_file() else {}
    for key, expected in (("question_count", 330), ("field_counts", field_counts), ("genre_counts", genre_counts), ("genre_pages", [f"archive/{genre['id']}.html" for genre in genres]), ("course_pages", ["archive/programming-shortest-course.html"]), ("video_keyword_feature", False), ("explanation_text_published", True), ("trace_program_count", 100), ("trace_link_count", 127), ("flowchart_link_count", 127)):
        if report.get(key) != expected:
            errors.append(f"video-library-build.json: {key} is out of sync")
    if report.get("course_question_numbers") != expected_course:
        errors.append("video-library-build.json: course_question_numbers are out of sync")

    term_paths = sorted((ROOT / "terms").glob("*/index.html"))
    term_page_meta: dict[str, str] = {}
    for path in term_paths:
        relative = path.relative_to(ROOT).as_posix()
        try:
            term_text = path.read_text(encoding="utf-8")
        except OSError as exc:
            errors.append(f"{relative}: cannot read: {exc}")
            continue
        tag = read_term_meta_from_html(term_text)
        if not tag:
            errors.append(f"{relative}: term tag metadata is required")
            continue
        if "study-atlas-term-summary" in term_text:
            errors.append(f"{relative}: obsolete study-atlas-term-summary metadata remains")
        if tag in term_page_meta:
            errors.append(f"{relative}: duplicate term tag metadata: {tag}")
        term_page_meta[tag] = path.parent.name
        if term_text.count(">確認テスト</h2>") != 1 or not all(asset in term_text for asset in (
            'src="../../assets/term-quiz.js?', 'href="../../info1-quiz-app/app/question-view.css?',
        )):
            errors.append(f"{relative}: the confirmation test heading or shared quiz assets are missing")
        quiz_cards = re.findall(r'<article class="question-card term-quiz-card" data-term-quiz data-answer-index="(\d+)" data-quiz-count="[1-5]">(.*?)</article>', term_text, re.DOTALL)
        if len(quiz_cards) != 1:
            errors.append(f"{relative}: exactly one fixed first question is required")
        else:
            answer_index, card = quiz_cards[0]
            choice_labels = re.findall(r'<li><span>(\d+)</span><p>', card)
            answer = re.search(r'<p class="correct-answer"><span>正解</span><strong>(\d+)．', card)
            if choice_labels != [str(index) for index in range(len(choice_labels))] or answer_index not in choice_labels or not answer or answer[1] != answer_index:
                errors.append(f"{relative}: the first question must identify the same correct choice in the quiz and the static answer")
        if any(marker in term_text for marker in (">例題</h2>", "アプリで解く", "アプリで類題を解く", "term-challenge", "challenge=")):
            errors.append(f"{relative}: obsolete example heading or app challenge remains")
        if '"@type":"Article"' not in term_text:
            errors.append(f"{relative}: Article JSON-LD is missing")

    tag_list: list[str] = []
    try:
        tag_list = read_tag_list(DEFAULT_TAG_LIST_PATH)
    except (OSError, ValueError) as exc:
        errors.append(f"authoritative term tag list could not be loaded: {exc}")
    term_index_path = ROOT / "terms" / "index.html"
    term_index_text = term_index_path.read_text(encoding="utf-8") if term_index_path.is_file() else ""
    term_index_entries = read_term_index_entries(term_index_text)
    expected_term_labels = [tag for tag in tag_list if tag in term_page_meta]
    if len(term_index_entries) != len(expected_term_labels):
        errors.append(
            f"terms/index.html: expected {len(expected_term_labels)} published guides, "
            f"found {len(term_index_entries)}"
        )
    if tag_list and [label for _, label, _ in term_index_entries] != expected_term_labels:
        errors.append("terms/index.html: published guides are out of sync with the authoritative tag list or include an unpublished tag")
    for kind, label, href in term_index_entries:
        if kind != "is-linked":
            errors.append(f"terms/index.html: non-linked term list item is visible: {label or '(missing label)'}")
            continue
        page = term_page_meta.get(label)
        if page is None:
            errors.append(f"terms/index.html: unpublished tag is visible: {label}")
        elif href != f"./{page}/":
            errors.append(f"terms/index.html: linked tag does not use its metadata-derived page URL: {label}")
    unknown_term_tags = sorted(set(term_page_meta) - set(tag_list))
    if unknown_term_tags:
        errors.append("term page tag(s) are not present in the authoritative tag list: " + ", ".join(unknown_term_tags))

    page_paths = sorted(
        path for path in ROOT.rglob("*.html")
        if not path.name.startswith("google")
        # Lab templates are fragments; validate their generated pages instead.
        and not path.is_relative_to(ROOT / "lab" / "tools" / "templates")
        # Embedded mock booklets have their own source/HTML/PDF validators.
        and not path.is_relative_to(ROOT / "mock-exams" / "exams")
        # Past-exam authoring fragments are inputs to the booklet generator.
        and not path.is_relative_to(ROOT / "scripts" / "past_exam_data")
    )
    parsers: dict[Path, PageParser] = {}
    expected_nav_labels = ("トップページ", "学習アプリ", "実戦演習", "ラボ", "問題を探す", "用語一覧", "プログラムトレース", "解説動画", "講義ノート")
    expected_footer_labels = (*expected_nav_labels, "このサイトについて", "使い方", "書籍案内", "プライバシーポリシー", "サイトマップ")
    for path in page_paths:
        try:
            page_text = path.read_text(encoding="utf-8")
            nav_match = re.search(r'<nav class="global-nav"[^>]*>(.*?)</nav>', page_text, flags=re.DOTALL)
            if nav_match is None:
                errors.append(f"{path.relative_to(ROOT)}: global header navigation is missing")
            else:
                nav_text = nav_match.group(1)
                nav_labels = tuple(unescape(label.strip()) for label in re.findall(r'<a\b[^>]*>(.*?)</a>', nav_text, flags=re.DOTALL))
                if nav_labels != expected_nav_labels:
                    errors.append(f"{path.relative_to(ROOT)}: global header navigation is missing or out of order")
            footer_match = re.search(r'<nav aria-label="フッターナビゲーション">(.*?)</nav>', page_text, flags=re.DOTALL)
            if footer_match is None:
                errors.append(f"{path.relative_to(ROOT)}: global footer navigation is missing")
            else:
                footer_text = footer_match.group(1)
                footer_labels = tuple(unescape(label.strip()) for label in re.findall(r'<a\b[^>]*>(.*?)</a>', footer_text, flags=re.DOTALL))
                if footer_labels != expected_footer_labels:
                    errors.append(f"{path.relative_to(ROOT)}: global footer navigation is missing or out of order")
            parsers[path.resolve()] = check_metadata(path, page_text, errors)
        except OSError as exc:
            errors.append(f"{path.relative_to(ROOT)}: cannot read: {exc}")
    for source, parser in parsers.items():
        for href in parser.links:
            target = local_target(source, href, APP_ROOT)
            if target is not None and not target.exists():
                errors.append(f"{source.relative_to(ROOT)}: broken local link {href}")

    shared_header = (ROOT / "assets" / "site-header.js").read_text(encoding="utf-8")
    shared_header_items = re.search(r'const navItems = \[([\s\S]*?)\];', shared_header)
    if shared_header_items is None:
        errors.append("site-header.js: shared menu items missing")
    else:
        shared_labels = re.findall(r'\["[^"]+", siteUrl\("[^"]*"\), "([^"]+)"\]', shared_header_items.group(1))
        if tuple(shared_labels) != expected_nav_labels:
            errors.append("site-header.js: shared menu order differs from static header")
    if 'pagePath.includes("/mock-exams/")' not in shared_header:
        errors.append("site-header.js: mock exam menu selection missing")

    # Keep the About and How-to content orders aligned with the homepage hierarchy.
    about_text = (ROOT / "about.html").read_text(encoding="utf-8")
    about_table_match = re.search(r'<table class="about-content-table">[\s\S]*?<tbody>([\s\S]*?)</tbody>', about_text)
    expected_about_links = (
        "./info1-quiz-app/app/", "./mock-exams/", "./lab/",
        "./info1-quiz-app/questions/", "./terms/", "./program-trace/",
        "./archive/", "./LectureNote/", "./books/",
    )
    if about_table_match is None:
        errors.append("about.html: content table is missing")
    else:
        about_rows = re.findall(r'<tr>([\s\S]*?)</tr>', about_table_match.group(1))
        about_links = [re.search(r'<a href="([^"]+)"', row) for row in about_rows]
        if len(about_rows) != len(expected_about_links) or any(m is None for m in about_links) or tuple(m.group(1) for m in about_links) != expected_about_links:
            errors.append("about.html: content table is not aligned with homepage order")
    guide_text = (ROOT / "study-guide.html").read_text(encoding="utf-8")
    guide_toc_match = re.search(r'<nav class="table-of-contents"[^>]*>([\s\S]*?)</nav>', guide_text)
    expected_guide_ids = (
        "learning-paths", "app", "mock-exams", "lab", "search", "terms",
        "trace", "studio", "resources", "lecture", "books", "routine",
    )
    if guide_toc_match is None:
        errors.append("study-guide.html: contents navigation is missing")
    else:
        guide_toc_ids = re.findall(r'<a href="#([^"]+)"', guide_toc_match.group(1))
        if tuple(guide_toc_ids) != expected_guide_ids:
            errors.append("study-guide.html: table of contents is not aligned with homepage order")
    guide_section_ids = re.findall(r'<section id="([^"]+)">', guide_text)
    if tuple(guide_section_ids) != expected_guide_ids:
        errors.append("study-guide.html: guide sections are not aligned with contents navigation")
    for id_ in expected_guide_ids[1:]:
        section_match = re.search(r'<section id="' + re.escape(id_) + r'">\s*<h2>([^<]+)</h2>', guide_text)
        if section_match is None or not section_match.group(1).strip():
            errors.append(f"study-guide.html: section heading missing at {id_}")

    top_text = (ROOT / "index.html").read_text(encoding="utf-8")
    main_match = re.search(r'<main id="main-content">(.*?)</main>', top_text, flags=re.DOTALL)
    main_text = main_match.group(1) if main_match else ""
    if '<h2 id="home-misc-heading">その他</h2>' not in top_text:
        errors.append("index.html: other content heading is missing")
    if any(text in main_text for text in ("INFORMATION I · STUDY ATLAS", "高校「情報Ⅰ」を、わかりやすく学ぶ", "CHOOSE YOUR STEP", "LEARNING RESOURCES", "SUPPORTING INFORMATION")):
        errors.append("index.html: removed introductory labels remain")
    if '<small>StudyAtlas</small>' not in main_text:
        errors.append("index.html: hero map label is missing")
    if '情報Ⅰを学ぶための総合学習サイトです。すべての教材を無料で利用でき、日々の授業から大学入学共通テスト対策まで幅広く活用していただけます。' not in main_text:
        errors.append("index.html: introductory description is outdated")
    if '<span class="card-arrow"' in main_text:
        errors.append("index.html: home card arrows should be removed")
    class_positions = [main_text.find(marker) for marker in (
        'class="hero"', 'class="section home-actions-section"',
        'class="section home-sub-section"', 'class="section home-experience-section"',
        'class="section home-misc-section"',
    )]
    if any(position < 0 for position in class_positions) or class_positions != sorted(class_positions):
        errors.append("index.html: required top-page section order is missing")
    if "MAIN LEARNING TOOL" in main_text or 'class="section section-app"' in main_text:
        errors.append("index.html: standalone learning-app section remains")
    hero_map_match = re.search(r'<div class="hero-map"[^>]*>.*?</div>\s*</div>', top_text, flags=re.DOTALL)
    if "hero-stats" in top_text or (hero_map_match and "<a" in hero_map_match.group(0)):
        errors.append("index.html: counts/map requirements are not satisfied")
    home_sections = [
        ("actions", "問題演習", (
            ("./info1-quiz-app/app/", "学習アプリ"),
            ("./mock-exams/", "実戦演習"),
        )),
        ("sub", "知識・理解", (
            ("./terms/", "用語一覧"),
            ("./LectureNote/", "講義ノート"),
            ("./archive/", "解説動画"),
            ("./info1-quiz-app/questions/", "問題検索"),
        )),
        ("experience", "実験・体験", (
            ("./lab/", "Interactive Lab"),
            ("./program-trace/", "プログラム実行"),
        )),
    ]
    for section, heading, expected_cards in home_sections:
        match = re.search(rf'<section class="section home-{section}-section"[^>]*>(.*?)</section>', main_text, flags=re.DOTALL)
        if match is None or '<div class="home-misc-grid">' not in match.group(1):
            errors.append(f"index.html: {heading} card grid is missing")
            continue
        section_text = match.group(1)
        if f'<h2 id="home-{section}-heading">{heading}</h2>' not in section_text:
            errors.append(f"index.html: {heading} heading is missing or outdated")
        cards = re.findall(r'<a class="home-action-card" href="([^"]+)">[^\n]*?<h3>([^<]+)</h3>', section_text)
        if cards != list(expected_cards):
            errors.append(f"index.html: {heading} cards, links or order are outdated")
    if "共通テスト過去問およびオリジナル模試を受験できます。" not in main_text:
        errors.append("index.html: mock exam description is outdated")
    if "さまざまなアプリを操作し、実験や可視化を通して情報のしくみを学べます。" not in main_text:
        errors.append("index.html: interactive lab description is outdated")
    if "home-action-card--main" in main_text or "home-action-label" in main_text:
        errors.append("index.html: former learning app highlight remains")
    misc_match = re.search(r'<section class="section home-misc-section"[^>]*>(.*?)</section>', main_text, flags=re.DOTALL)
    if misc_match is None:
        errors.append("index.html: other content section is missing")
    else:
        misc_text = misc_match.group(1)
        expected_misc = ("このサイトについて", "使い方", "データ同期", "書籍案内")
        misc_positions = [misc_text.find(f"<h3>{label}</h3>") for label in expected_misc]
        if any(position < 0 for position in misc_positions) or misc_positions != sorted(misc_positions):
            errors.append("index.html: other content cards are missing or out of order")
        if 'href="./about.html"' not in misc_text:
            errors.append("index.html: other content about link missing")
    for href in ("./info1-quiz-app/app/", "./info1-quiz-app/questions/", "./archive/", "./LectureNote/", "./program-trace/", "./lab/", "./mock-exams/", "./study-guide.html", "./books/", "./terms/"):
        if f'href="{href}"' not in top_text:
            errors.append(f"index.html: primary link is missing: {href}")
    archive_index_text = (ROOT / "archive" / "index.html").read_text(encoding="utf-8")
    if '<a class="archive-course-card"' not in archive_index_text or '<aside class="archive-course-card"' in archive_index_text:
        errors.append("archive/index.html: shortest course must be one linked card")
    if "掲載内容について" in archive_index_text or "問題を探してアプリで挑戦" in archive_index_text:
        errors.append("archive/index.html: removed supporting cards remain")
    books_index_text = (ROOT / "books" / "index.html").read_text(encoding="utf-8")
    if "このページについて" in books_index_text or "無料コンテンツから始める" in books_index_text:
        errors.append("books/index.html: removed supporting sections remain")
    home_learning = (ROOT / "assets" / "home-learning.js").read_text(encoding="utf-8")
    if "info1LearningRecord:v1" not in home_learning or "summarizeQuestionRecord" not in home_learning or "これまで延べ${attempts}問に回答" not in home_learning or "StudyAtlasLecture" in home_learning:
        errors.append("home-learning.js: safe question-history summary is missing or lecture state leaked")
    site_css = (ROOT / "assets" / "site.css").read_text(encoding="utf-8")
    home_css = (ROOT / "assets" / "home.css").read_text(encoding="utf-8")
    if not re.search(r'href="\./assets/home\.css(?:\?[^"]*)?"', top_text):
        errors.append("index.html: missing home stylesheet")
    for marker in (".home-action-grid", ".home-action-heading", ".home-misc-grid"):
        if marker not in home_css:
            errors.append(f"home.css: required homepage layout style is missing: {marker}")
    if ".video-genre-back-link" not in site_css:
        errors.append("site.css: video genre back link style is missing")
    for marker in (".archive-genre-section", ".archive-genre-links", ".archive-genre-link", ".page-numbers", ".page-ellipsis", ".pagination-top", ".field-grid", ".field-card", ".topic-list", ".key-advice"):
        if marker in site_css:
            errors.append(f"site.css: obsolete reorganized-page style remains: {marker}")
    for marker in ("video-keywords", "keyword-link", "video-filter"):
        if marker in site_css:
            errors.append(f"site.css: obsolete video keyword style remains: {marker}")
    lecture_index = (ROOT / "LectureNote" / "index.html").read_text(encoding="utf-8")
    if "archive-stats" in lecture_index:
        errors.append("LectureNote/index.html: redundant numeric summary remains")

    sitemap_path = ROOT / "sitemap.xml"
    sitemap_urls: list[str] = []
    if sitemap_path.is_file():
        try:
            sitemap_urls = [node.text.strip() for node in ET.parse(sitemap_path).getroot().findall(".//{*}loc") if node.text and node.text.strip()]
        except ET.ParseError as exc:
            errors.append(f"sitemap.xml: invalid XML: {exc}")
    else:
        errors.append("sitemap.xml is missing")
    if len(sitemap_urls) != len(set(sitemap_urls)):
        errors.append("sitemap.xml contains duplicate URLs")
    expected_portal_paths = [
        "index.html", "study-guide.html", "data-sync/index.html", "about.html", "privacy.html", "sitemap.html", "terms/index.html", "books/index.html",
        *lecture_page_paths(),
        "program-trace/index.html", "mock-exams/index.html", "program-trace/studio/index.html", "program-trace/studio/guide.html",
        "lab/index.html", "lab/cpu-memory/index.html", "lab/os-work/index.html", "lab/crypto-communication/index.html", "lab/color-vision/index.html", "lab/thinking-tools/index.html", "lab/radix-conversion/index.html", "lab/digital-image/index.html", "lab/image-compression/index.html", "lab/digital-audio/index.html", "lab/logic-circuit/index.html", "lab/flowchart/index.html", "lab/packet-routing/index.html", "lab/relational-database/index.html", "lab/question-map/index.html",
        *(path.relative_to(ROOT).as_posix() for path in sorted((ROOT / "lab" / "statistics").glob("**/index.html")) if path.parent.name not in {"lorenz", "summary", "probability"}), *report.get("learning_pages", []),
    ]
    expected_portal_paths.extend(path.relative_to(ROOT).as_posix() for path in term_paths)
    expected_app_paths: list[str] = []
    app_report_path = APP_ROOT / "docs" / "reports" / "question-library-build.json"
    if app_report_path.is_file():
        app_report = json.loads(app_report_path.read_text(encoding="utf-8"))
        expected_app_paths = [*app_report.get("learning_pages", []), app_report.get("related_app_page", "")]
    expected_sitemap = [public_url(path) for path in dict.fromkeys(expected_portal_paths)] + [app_public_url(path) for path in dict.fromkeys(expected_app_paths)]
    if sitemap_urls != expected_sitemap:
        errors.append("sitemap.xml is not synchronized with the current portal/app build reports")
    if public_url("program-trace/run.html") in sitemap_urls:
        errors.append("sitemap.xml must not include the noindex program execution entry")
    if public_url("program-trace/studio/share.html") in sitemap_urls:
        errors.append("sitemap.xml must not include the noindex shared execution entry")
    if any("archive/keywords.html" in url or "questions/tags.html" in url for url in sitemap_urls):
        errors.append("sitemap.xml contains an obsolete keyword or legacy question URL")

    forbidden_files = ("archive/keywords.html", "archive/information-society-design.html", "archive/digital.html", "archive/network.html", "archive/programming.html")
    scanned_files = [path for path in ROOT.rglob("*") if path.is_file() and path.suffix.lower() in {".html", ".js", ".json", ".md", ".py", ".xml"} and path.name not in {"validate_portal.py"} and path.relative_to(ROOT).as_posix() != "docs/reports/portal-validation.json"]
    for path in scanned_files:
        text = path.read_text(encoding="utf-8", errors="ignore")
        for token in forbidden_files:
            if token in text:
                errors.append(f"obsolete URL remains in {path.relative_to(ROOT)}: {token}")
    if not (ROOT / "robots.txt").is_file() or f"Sitemap: {SITE_ORIGIN}sitemap.xml" not in (ROOT / "robots.txt").read_text(encoding="utf-8"):
        errors.append("robots.txt does not advertise sitemap.xml")

    report_out = {
        "status": "pass" if not errors else "fail",
        "html_pages_checked": len(page_paths),
        "archive_html": len(archive_html),
        "normal_video_questions": len(rendered_normal),
        "shortest_course_questions": len(course_rendered),
        "term_pages": len(term_paths),
        "term_index_tags": len(tag_list),
        "term_index_linked": sum(label in term_page_meta for label in tag_list),
        "field_counts": field_counts,
        "genre_counts": genre_counts,
        "sitemap_urls": len(sitemap_urls),
        "errors": errors,
        "warnings": warnings,
        "checks": [
            "330 video questions, five fields, 21 genres, and exact shortest course",
            "video pages embed videos inside the answer panel and support branching infinite scroll without keyword UI or redundant navigation",
            "portal metadata, breadcrumbs, local links, and sitemap synchronization",
            "simplified top-page order and safe learning-history summary",
            "LectureNote index no longer exposes redundant numeric summary",
        ],
    }
    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    REPORT_PATH.write_text(json.dumps(report_out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for warning in warnings:
        print(f"WARNING: {warning}")
    for error in errors:
        print(f"ERROR: {error}", file=sys.stderr)
    print(f"status={report_out['status']} pages={len(page_paths)} archive={len(archive_html)} sitemap={len(sitemap_urls)}")
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
