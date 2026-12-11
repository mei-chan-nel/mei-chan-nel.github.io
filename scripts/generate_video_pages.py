from __future__ import annotations

import html
import hashlib
import json
import re
from collections import Counter
from datetime import date
from functools import lru_cache
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DATA_PATH = ROOT / "data" / "video-questions.json"
EXPLANATIONS_PATH = ROOT / "data" / "video-explanations.json"
CURRICULUM_PATH = ROOT / "data" / "video-curriculum.json"
OUTPUT_DIR = ROOT / "archive"
REPORT_PATH = ROOT / "docs" / "video-library-build.json"
SITE_ORIGIN = "https://mei-chan-nel.com/"
OG_IMAGE_URL = f"{SITE_ORIGIN}assets/og/study-atlas-home-og.png"
OG_IMAGE_ALT = "情報Ⅰ Study Atlasの学習マップと「知識を、ひろげ、つなげる」のメッセージ"
OG_IMAGE_WIDTH = 1734
OG_IMAGE_HEIGHT = 907
ADSENSE_CLIENT = "ca-pub-6257644709224446"
ADSENSE_SCRIPT = f'''    <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client={ADSENSE_CLIENT}" crossorigin="anonymous"></script>'''
MANUAL_ADS_SCRIPT = '''    <script src="../assets/manual-ads.js?v=2026120101" defer></script>'''
EXPECTED_COURSE = [231, 233, 235, 236, 241, 242, 248, 252, 255, 260, 263, 265, 270, 272, 276, 278, 281, 282, 285, 292, 301, 310, 315, 318, 324, 325, 330]
# Keep the approved order and question allocation independent of the editable curriculum.
EXPECTED_GENRE_NUMBERS = {
    "information-society-morals": [1, 2, 3, 4, 5, 6, 7],
    "information-society-intellectual-property": [8, 9, 10, 14, 15, 16, 17, 21, 28],
    "information-society-copyright-use": [11, 12, 13, 18, 19, 22, 25, 26, 27],
    "information-society-licensing": [20, 23, 24, 29, 30, 31, 32],
    "information-design-communication": [33, 58, 59, 60, 61],
    "information-design-accessibility": [34, 35, 36, 37, 38, 39, 41, 51],
    "information-design-web": [40, 42, 43, 45, 46, 47, 44, 48, 49, 50],
    "information-design-organization": [52, 53, 54, 55, 56, 57],
    "information-design-problem-solving": [62, 63, 64, 65],
    "digital-information-amount": [66, 68, 69, 70, 71, 72, 89],
    "digital-calculation": [73, 74, 75, 76, 77],
    "digital-binary-arithmetic": [78, 79, 80, 81, 82],
    "digital-precision": [83, 84, 85, 86, 87, 88, 123, 124, 125],
    "digital-logic-circuits": [90, 91, 92, 93, 94, 95],
    "digital-data": [67, 96, 97, 98, 99],
    "digital-compression": [100, 101, 102, 103, 104],
    "digital-computers": [105, 106, 107, 108, 109, 110],
    "digital-cpu": [111, 112, 113, 114, 115, 116],
    "digital-software": [117, 118, 119, 120, 121, 122],
    "network-fundamentals": [126, 127, 128, 129, 130, 131, 132, 133],
    "network-processing": [134, 135, 136, 137, 138, 139, 140],
    "network-routing": [141, 142, 143, 144, 145, 146, 147, 148, 160],
    "network-protocols": [149, 150, 151, 161, 162, 163],
    "network-ip-dns": [152, 153, 154, 155, 156, 157, 158, 159],
    "network-web-mail": [164, 165, 166, 172, 173],
    "network-http": [167, 168, 169, 170, 171, 174, 175],
    "network-information-systems": [184, 185, 186, 187, 188, 189],
    "network-search": [190, 191, 192, 193, 194],
    "network-databases": [195, 196, 197, 198, 199, 200, 201, 202, 203, 204],
    "network-emerging": [205, 206, 207, 208, 212, 213, 214, 215],
    "network-security": [217, 176, 178, 179, 216],
    "network-safe-use": [177, 180, 181, 182, 183],
    "network-cryptography": [222, 223, 224, 225, 226, 227, 228, 229, 230],
    "network-safety": [209, 210, 211, 218, 219, 220, 221],
    "programming-variables-arrays": [231, 232, 233, 234, 235],
    "programming-types": [236, 237, 238, 239, 240],
    "programming-arrays": [241, 242, 243, 244, 245, 246, 247],
    "programming-matrices": [248, 249, 250, 251],
    "programming-branches": [252, 253, 254, 255, 256, 257, 258, 259],
    "programming-conditions": [260, 261, 262, 263, 264, 265, 266, 267, 268, 269],
    "programming-loops": [270, 271, 272, 273, 274, 275, 276],
    "programming-nested": [277, 278, 279, 280, 281, 282, 283, 284],
    "programming-while": [285, 286, 287, 288, 289, 290, 291],
    "programming-aggregation": [292, 293, 294, 295, 301],
    "programming-integers": [296, 297, 298, 299, 300, 302],
    "programming-radix": [303, 304, 305, 306, 307, 308, 309],
    "programming-search-sort": [310, 311, 312, 313, 314, 315, 316, 317],
    "programming-functions": [318, 319, 320, 321, 322],
    "programming-simulation": [323, 324, 325, 326, 327, 328, 329, 330],
}
EXPECTED_FIELD_GENRES = {
    field: [key for key in EXPECTED_GENRE_NUMBERS if key.startswith(field + "-")]
    for field in ("information-society", "information-design", "digital", "network", "programming")
}


def e(value: object) -> str:
    return html.escape(str(value), quote=True)


def structured_data(value: dict[str, object]) -> str:
    return f'<script type="application/ld+json">{json.dumps(value, ensure_ascii=False, separators=(",", ":"))}</script>'


def clean_html(value: str) -> str:
    """Keep generated pages stable and free of whitespace-only lines."""
    return re.sub(r"[ \t]+\n", "\n", value).rstrip() + "\n"


def breadcrumb_data(items: list[tuple[str, str]]) -> dict[str, object]:
    return {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        "itemListElement": [
            {"@type": "ListItem", "position": index, "name": label, "item": url}
            for index, (label, url) in enumerate(items, start=1)
        ],
    }


def head(title: str, description: str, canonical_path: str, *, ads: bool = False, video_script: bool = False) -> str:
    canonical = f"{SITE_ORIGIN}{canonical_path}"
    ad_scripts = f"\n{ADSENSE_SCRIPT}\n{MANUAL_ADS_SCRIPT}" if ads else ""
    video_embed_script = (
        '\n    <script src="../assets/video-embeds.js?v=2026121102" defer></script>'
        '\n    <script type="module" src="../assets/video-reader.js?v=2026121102"></script>'
        if video_script
        else ""
    )
    return f"""<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <script src="../assets/site-analytics.js?v=2026101201" defer></script>
    <title>{e(title)}</title>
    <meta name="description" content="{e(description)}" />
    <meta name="theme-color" content="#102f35" />
    <meta property="og:type" content="website" />
    <meta property="og:locale" content="ja_JP" />
    <meta property="og:site_name" content="情報Ⅰ Study Atlas" />
    <meta property="og:title" content="{e(title)}" />
    <meta property="og:description" content="{e(description)}" />
    <meta property="og:url" content="{e(canonical)}" />
    <meta property="og:image" content="{OG_IMAGE_URL}" />
    <meta property="og:image:secure_url" content="{OG_IMAGE_URL}" />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:width" content="{OG_IMAGE_WIDTH}" />
    <meta property="og:image:height" content="{OG_IMAGE_HEIGHT}" />
    <meta property="og:image:alt" content="{OG_IMAGE_ALT}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:image" content="{OG_IMAGE_URL}" />
    <meta name="twitter:image:alt" content="{OG_IMAGE_ALT}" />
    <link rel="canonical" href="{e(canonical)}" />
    <link rel="icon" href="/assets/favicon.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="../assets/site.css?v=2026121102" />{ad_scripts}{video_embed_script}
  </head>"""


def header(current: str) -> str:
    links = [
        ("home", "../", "トップページ"),
        ("app", "../info1-quiz-app/app/", "学習アプリ"),
        ("mock", "../mock-exams/", "実戦演習"),
        ("lab", "../lab/", "ラボ"),
        ("questions", "../info1-quiz-app/questions/", "問題を探す"),
        ("terms", "../terms/", "用語一覧"),
        ("trace", "../program-trace/", "プログラムトレース"),
        ("archive", "./", "解説動画"),
        ("lecture", "../LectureNote/", "講義ノート"),
    ]
    nav = "".join(
        f'<a href="{href}"{(" aria-current=\"page\"" if key == current else "")}>{label}</a>'
        for key, href, label in links
    )
    return f"""  <body>
    <a class="skip-link" href="#main-content">本文へ移動</a>
    <header class="site-header">
      <div class="header-inner">
        <a class="brand" href="../">
          <span class="brand-mark" aria-hidden="true">I</span>
          <span><strong>情報Ⅰ Study Atlas</strong><small>知識を、ひろげ、つなげる</small></span>
        </a>
        <nav class="global-nav" aria-label="メインナビゲーション">{nav}</nav>
      </div>
    </header>"""


def footer() -> str:
    return """    <footer class="site-footer">
      <div class="footer-grid">
        <div><p class="footer-brand">情報Ⅰ Study Atlas</p><p class="footer-copy">知識を、ひろげ、つなげる</p></div>
        <nav aria-label="フッターナビゲーション">
          <a href="../">トップページ</a>
          <a href="../info1-quiz-app/app/">学習アプリ</a>
          <a href="../mock-exams/">実戦演習</a>
          <a href="../lab/">ラボ</a>
          <a href="../info1-quiz-app/questions/">問題を探す</a>
          <a href="../terms/">用語一覧</a>
          <a href="../program-trace/">プログラムトレース</a>
          <a href="./">解説動画</a>
          <a href="../LectureNote/">講義ノート</a>
          <a href="../about.html">このサイトについて</a>
          <a href="../study-guide.html">使い方</a>
          <a href="../books/">書籍案内</a>
          <a href="../privacy.html">プライバシーポリシー</a>
          <a href="../sitemap.html">サイトマップ</a>
        </nav>
      </div>
      <p class="copyright"><small>&copy; 2026 めいちゃんねる</small></p>
    </footer>
    <script src="../assets/site-header.js?v=20261101-nav-order"></script>
  </body>
</html>
"""


def breadcrumb(items: list[tuple[str, str | None]]) -> str:
    parts = []
    for label, href in items:
        if href:
            parts.append(f'<a href="{e(href)}">{e(label)}</a>')
        else:
            parts.append(f'<span aria-current="page">{e(label)}</span>')
    return '<nav class="breadcrumb" aria-label="パンくずリスト">' + '<span aria-hidden="true">/</span>'.join(parts) + "</nav>"


def prose_markup(text: str) -> str:
    normalized = str(text).replace("\r\n", "\n").replace("\r", "\n")
    normalized = re.sub(r"(?<=[。！？])(?=\S)", "\n", normalized)
    normalized = re.sub(r"(?<!^)(?<!\n)(?=(?:ただし|なお)[、，])", "\n", normalized)
    lines = [line.strip() for line in normalized.split("\n") if line.strip()]
    return "<br />\n            ".join(e(line) for line in lines)


def question_parts(question: dict[str, object], section_id: str) -> tuple[str, str]:
    text = str(question["question"]).replace("\r\n", "\n").replace("\r", "\n")
    if not section_id.startswith("programming"):
        return text, ""
    lines = text.split("\n")
    code_start = next(
        (
            index
            for index, line in enumerate(lines)
            if re.match(r"^\s*(?:（\d+）|\d+[．.]|プログラム[A-ZＡ-Ｚ])", line)
        ),
        len(lines),
    )
    heading = "\n".join(lines[:code_start]).strip() or "プログラムを読み、問いに答えよ。"
    code = "\n".join(line.rstrip() for line in lines[code_start:]).strip()
    return heading, code


def question_markup(question: dict[str, object], section_id: str) -> str:
    heading, code = question_parts(question, section_id)
    code_block = (
        f'<pre class="question-code" tabindex="0" aria-label="Q{int(question["number"]):03d}のプログラム"><code>{e(code)}</code></pre>'
        if code
        else ""
    )
    return f"<h2>{prose_markup(heading)}</h2>{code_block}"


@lru_cache(maxsize=1)
def trace_programs() -> dict[int, str]:
    source = (ROOT / 'program-trace' / 'video-program-data.js').read_text(encoding='utf-8')
    records = json.loads(source.split('export const VIDEO_PROGRAM_DATA = ', 1)[1].strip().removesuffix(';'))
    programs = {int(record['number']): str(record['id']) for record in records}
    if sorted(programs) != list(range(231, 331)):
        raise ValueError('Trace programs must cover Q231-Q330 exactly once. Run scripts/build_video_programs.py first.')
    questions = {int(q['number']): q for section in json.loads(DATA_PATH.read_text(encoding='utf-8'))['sections'] for q in section['questions']}
    for record in records:
        question = questions[int(record['number'])]
        if record['originalHash'] != hashlib.sha256(question['question'].encode('utf-8')).hexdigest():
            raise ValueError(f"Q{record['number']}: trace data is out of sync. Run scripts/build_video_programs.py first.")
    return programs


def answer_videos(number: int, videos: list[dict[str, str]]) -> str:
    items = []
    for index, video in enumerate(videos, start=1):
        frame_id = f"video-{number}-{index}"
        suffix = f" {index}" if len(videos) > 1 else ""
        items.append(
            f'''<div class="video-embed-item">
                  <span class="video-embed-label">解説動画{suffix}</span>
                  <div class="video-frame" id="{frame_id}" data-video-id="{e(video['id'])}" data-video-title="{e(video['title'])}" hidden></div>
                </div>'''
        )
    return '<div class="video-answer-videos" hidden>\n                ' + "\n                ".join(items) + "\n              </div>"


def programming_tools(number: int, section_id: str) -> str:
    programs = trace_programs()
    if number not in programs:
        return ""
    program_id = programs[number]
    href = f"../program-trace/run.html?from={section_id}#{program_id}"
    flow_href = f"../lab/flowchart/?from={section_id}&question={program_id}#run"
    return f'''          <div class="video-question-tools"><div class="video-action-row">
              <a class="program-trace-link" href="{e(href)}">実行する</a>
              <a class="program-flowchart-link program-trace-link" href="{e(flow_href)}">フローチャートで表示する</a></div></div>'''


def question_card(question: dict[str, object], section_id: str, meta: str) -> str:
    number = int(question["number"])
    explanation = prose_markup(str(question["explanation"]))
    videos_html = answer_videos(number, list(question.get("videos") or []))
    tools_html = programming_tools(number, section_id)
    tools_block = f"\n{tools_html}" if tools_html else ""
    return f'''        <article class="video-question-card" id="q-{number}">
          <div class="video-question-meta"><span>{e(meta)}</span></div>
          {question_markup(question, section_id)}
          <details class="video-answer-panel">
            <summary>答えと解説を見る<span class="detail-icon" aria-hidden="true"></span></summary>
            <div class="video-answer-content">
              <p class="video-answer-row"><span>答え</span><strong>{e(question['answer'])}</strong></p>
              <p class="video-explanation-row"><span>解説</span><span class="video-explanation-text">{explanation}</span></p>
              {videos_html}
            </div>
          </details>{tools_block}
        </article>'''


def round_positive_fraction(numerator: int, denominator: int) -> int:
    """Match JavaScript Math.round for the positive fractions used by the placement rule."""
    return (2 * numerator + denominator) // (2 * denominator)


def video_ad_positions(question_count: int) -> list[int]:
    if question_count <= 5:
        return []
    if question_count <= 10:
        return [5]
    if question_count <= 15:
        return [5, 10]
    positions = [
        round_positive_fraction(question_count, 4),
        round_positive_fraction(question_count, 2),
        round_positive_fraction(3 * question_count, 4),
    ]
    return sorted({position for position in positions if 0 < position < question_count})


def manual_article_ad(after_question: int) -> str:
    return (
        '        <div class="manual-ad-slot manual-ad-slot--article" '
        f'data-manual-ad="article" data-ad-after-question="{after_question}" hidden></div>'
    )


def render_video_cards(questions: list[dict[str, object]], section_id: str, meta_builder, headings=None) -> str:
    ad_positions = set(video_ad_positions(len(questions)))
    parts: list[str] = []
    for index, question in enumerate(questions, start=1):
        heading = (headings or {}).get(str(question["number"]))
        if heading:
            parts.append(f'        <h2 class="video-topic-heading">{e(heading)}</h2>')
        parts.append(question_card(question, section_id, meta_builder(index, question)))
        if index in ad_positions:
            parts.append(manual_article_ad(index))
    return "\n".join(parts)


def page_href(identifier: str) -> str:
    return f"{identifier}.html"


def theme_groups(items, current=None):
    groups = []
    for label in dict.fromkeys(item["group"] for item in items):
        members = [item for item in items if item["group"] == label]
        links = []
        for item in members:
            active = ' aria-current="page"' if item["id"] == current else ""
            links.append(f'<a href="{page_href(item["id"])}" data-video-nav="{e(item["id"])}"{active}>{e(item["label"])}</a>')
        expanded = " open" if any(item["id"] == current for item in members) else ""
        groups.append(f'<details class="video-theme-group"{expanded}><summary>{e(label)}</summary><div class="video-genre-links">{"".join(links)}</div></details>')
    return "".join(groups)


def genre_nav(genre: dict[str, object], genres: list[dict[str, object]], position: str) -> str:
    same_field = [item for item in genres if item["field_id"] == genre["field_id"]]
    same_field_links = theme_groups(same_field, genre["id"])
    heading_id = f"genre-navigation-{position}-heading"
    heading_label = "テーマ" if position == "top" else "分野"
    course_link = ""
    if genre["field_id"] == "programming" and position == "top":
        course_link = '<p class="video-genre-course-link"><a href="programming-shortest-course.html" data-video-nav="programming-shortest-course">最短学習</a></p>'
    static_only = " data-video-static-only" if position == "bottom" else ""
    return f'''<section class="video-genre-navigation" aria-labelledby="{heading_id}"{static_only}>
        <h2 id="{heading_id}">{heading_label}</h2>
        {same_field_links}
        {course_link}
        <p class="video-genre-back-link"><a href="./">一覧へ</a></p>
      </section>'''


def course_nav(genres: list[dict[str, object]]) -> str:
    programming_genres = [genre for genre in genres if genre["field_id"] == "programming"]
    genre_links = theme_groups(programming_genres)
    return f'''<section class="video-genre-navigation" aria-labelledby="course-navigation-heading">
        <h2 id="course-navigation-heading">テーマ</h2>
        {genre_links}
        <p class="video-genre-course-link"><a href="programming-shortest-course.html" data-video-nav="programming-shortest-course" aria-current="page">最短学習</a></p>
        <p class="video-genre-back-link"><a href="./">一覧へ</a></p>
      </section>'''


def archive_index(fields: list[dict[str, object]], course: dict[str, object]) -> str:
    field_sections = []
    serial = 0
    for index, field in enumerate(fields, start=1):
        cards = []
        current = None
        for genre in field["genres"]:
            serial += 1
            if current != genre["group"]:
                current = genre["group"]
                cards.append(f'<h3 class="archive-group-heading">{e(current)}</h3>')
            videos = sum(len(q["videos"]) for q in genre["questions"])
            cards.append(
                f'''          <a class="archive-field-card" href="{page_href(str(genre['id']))}">
            <span>V{serial:02d}</span><div><h4>{e(genre['label'])}</h4><p>{e(genre['description'])}</p><small>{len(genre['questions'])}問・動画{videos}本</small></div>
          </a>'''
            )
        course_card = ""
        if field["id"] == "programming":
            course_card = f'''<a class="archive-course-card" href="{page_href(str(course['id']))}"><div><h3>{e(course['label'])}</h3><p>{e(course['description'])}</p><small>{len(course['questions'])}問・動画28本</small></div></a>'''
        field_sections.append(
            f'''      <section class="archive-field-section" id="{e(field['id'])}" aria-labelledby="{e(field['id'])}-heading">
        <div class="section-heading"><div><h2 id="{e(field['id'])}-heading">{e(field['label'])}</h2></div><p>{e(field['description'])}</p></div>
        <div class="archive-field-grid">{''.join(cards)}</div>
        {course_card}
      </section>'''
        )
    title = "解説動画一覧｜情報Ⅰ Study Atlas"
    description = "情報Ⅰの一問一答330問を、情報社会・情報デザイン・デジタル・ネットワーク・プログラミングの5分野と49テーマで学べる解説動画一覧です。"
    schema = structured_data({
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        "name": title,
        "description": description,
        "url": f"{SITE_ORIGIN}archive/",
        "isPartOf": {"@type": "WebSite", "name": "情報Ⅰ Study Atlas", "url": SITE_ORIGIN},
    }) + structured_data(breadcrumb_data([("学習トップ", SITE_ORIGIN), ("解説動画", f"{SITE_ORIGIN}archive/")]))
    return f'''{head(title, description, "archive/")}
{header("archive")}
    <main id="main-content" class="subpage simple-page archive-page">
      <nav class="breadcrumb" aria-label="パンくずリスト"><a href="../">学習トップ</a><span aria-hidden="true">/</span><span aria-current="page">解説動画</span></nav>
      <h1 class="visually-hidden">解説動画で学ぶ 情報Ⅰ一問一答</h1>
      <nav class="video-genre-links archive-jumps" aria-label="分野へ移動">
        {"".join(f'<a href="#{e(f["id"])}">{e(f["label"])}</a>' for f in fields)}
      </nav>
      <section class="archive-intro" aria-label="分野別の解説動画">
        {''.join(field_sections)}
      </section>
    </main>
    {schema}
{footer()}'''


def genre_page(genre: dict[str, object], genres: list[dict[str, object]]) -> str:
    questions = list(genre["questions"])
    path = f"archive/{genre['id']}.html"
    title = f"{genre['label']}｜解説動画｜情報Ⅰ Study Atlas"
    description = f"情報Ⅰ「{genre['field_label']}・{genre['label']}」の一問一答{len(questions)}問。答えと解説を開くと、文章の解説に続いて解説動画でも学べます。"
    cards = render_video_cards(
        questions,
        str(genre["id"]),
        lambda index, question: f"{genre['field_label']} · {genre['label']} · {index}/{len(questions)} · Q{question['number']}",
        genre.get("headings"),
    )
    schema = structured_data({
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        "name": title,
        "description": description,
        "url": f"{SITE_ORIGIN}{path}",
        "inLanguage": "ja",
        "about": ["情報Ⅰ", "大学入学共通テスト", str(genre["field_label"]), str(genre["label"])],
        "numberOfItems": len(questions),
        "isPartOf": {"@type": "WebSite", "name": "情報Ⅰ Study Atlas", "url": SITE_ORIGIN},
    }) + structured_data(breadcrumb_data([
        ("学習トップ", SITE_ORIGIN), ("解説動画", f"{SITE_ORIGIN}archive/"),
        (str(genre["field_label"]), f"{SITE_ORIGIN}archive/#{genre['field_id']}"),
        (str(genre["label"]), f"{SITE_ORIGIN}{path}"),
    ]))
    return f'''{head(title, description, path, ads=True, video_script=True)}
{header("archive")}
    <main id="main-content" class="subpage archive-page">
      {breadcrumb([("学習トップ", "../"), ("解説動画", "./"), (str(genre["field_label"]), f"./#{genre['field_id']}"), (str(genre["label"]), None)])}
      <div data-video-article="{e(genre['id'])}">
        <h1 class="visually-hidden">{e(genre['label'])}</h1>
        {genre_nav(genre, genres, "top")}
        <section class="video-question-list" aria-label="{e(genre['label'])}の問題">{cards}</section>
      </div>
      {genre_nav(genre, genres, "bottom")}
      <aside class="content-note archive-policy" data-video-static-only><h2>学び方</h2><p>まず問題を自分で考え、「答えと解説を見る」を開いて文章の解説と解説動画で確認しましょう。</p></aside>
    </main>
    {schema}
{footer()}'''


def course_page(course: dict[str, object], genres: list[dict[str, object]]) -> str:
    questions = list(course["questions"])
    path = f"archive/{course['id']}.html"
    title = f"{course['label']}｜解説動画｜情報Ⅰ Study Atlas"
    description = f"プログラミングの解説動画を指定順の{len(questions)}問で学ぶ最短コースです。"
    cards = render_video_cards(
        questions,
        str(course["id"]),
        lambda index, question: f"COURSE {index:02d}/{len(questions):02d} · Q{int(question['number']):03d}",
    )
    schema = structured_data({
        "@context": "https://schema.org",
        "@type": "Course",
        "name": title,
        "description": description,
        "url": f"{SITE_ORIGIN}{path}",
        "provider": {"@type": "Organization", "name": "情報Ⅰ Study Atlas", "url": SITE_ORIGIN},
        "numberOfItems": len(questions),
    }) + structured_data(breadcrumb_data([
        ("学習トップ", SITE_ORIGIN), ("解説動画", f"{SITE_ORIGIN}archive/"),
        ("プログラミング", f"{SITE_ORIGIN}archive/#programming"), (str(course["label"]), f"{SITE_ORIGIN}{path}"),
    ]))
    return f'''{head(title, description, path, ads=True, video_script=True)}
{header("archive")}
    <main id="main-content" class="subpage archive-page">
      {breadcrumb([("学習トップ", "../"), ("解説動画", "./"), ("プログラミング", "./#programming"), (str(course["label"]), None)])}
      <div data-video-article="{e(course['id'])}">
        <h1 class="visually-hidden">{e(course['label'])}</h1>
        {course_nav(genres)}
        <section class="video-question-list" aria-label="{e(course['label'])}の問題">{cards}</section>
      </div>
      <aside class="content-note archive-policy" data-video-static-only><h2>コースについて</h2><p>このページは通常のジャンル別一覧とは別に、プログラミングを指定順で進めるための27問を掲載しています。</p></aside>
    </main>
    {schema}
{footer()}'''


def load_curriculum(data: dict[str, object], explanations: dict[str, str]) -> tuple[list[dict[str, object]], dict[str, object]]:
    source_questions = [question for section in data.get("sections", []) for question in section.get("questions", [])]
    if len(source_questions) != 330 or sorted(int(q["number"]) for q in source_questions) != list(range(1, 331)):
        raise ValueError("video-questions.json must contain exactly Q1-Q330")
    by_number = {int(question["number"]): question for question in source_questions}
    if any(not question.get("videos") for question in source_questions):
        raise ValueError("Every video question must have at least one mapped video")
    expected_explanation_keys = {str(number) for number in range(1, 331)}
    if set(explanations) != expected_explanation_keys or any(not str(explanations[key]).strip() for key in expected_explanation_keys):
        raise ValueError("video-explanations.json must contain one non-empty explanation for Q1-Q330")
    by_number = {
        number: {**question, "explanation": explanations[str(number)]}
        for number, question in by_number.items()
    }
    curriculum = json.loads(CURRICULUM_PATH.read_text(encoding="utf-8"))
    fields = curriculum.get("fields") or []
    field_ids = [field.get("id") for field in fields]
    if field_ids != list(EXPECTED_FIELD_GENRES):
        raise ValueError(f"Curriculum field IDs/order are incorrect: {field_ids}")
    genres: list[dict[str, object]] = []
    used: list[int] = []
    for field in fields:
        field_id = str(field["id"])
        field_genres = field.get("genres", [])
        genre_ids = [genre.get("id") for genre in field_genres]
        if genre_ids != EXPECTED_FIELD_GENRES[field_id]:
            raise ValueError(f"Curriculum genre IDs/order are incorrect for {field_id}: {genre_ids}")
        for genre in field_genres:
            numbers = [int(number) for number in genre.get("numbers", [])]
            genre_id = str(genre["id"])
            if numbers != EXPECTED_GENRE_NUMBERS[genre_id]:
                raise ValueError(f"Curriculum numbers are incorrect for {genre_id}: {numbers}")
            used.extend(numbers)
            genres.append({**field, **genre, "field_id": field["id"], "field_label": field["label"], "questions": [by_number[number] for number in numbers]})
    if sorted(used) != list(range(1, 331)):
        raise ValueError("Genre curriculum must cover Q1-Q330 exactly once")
    courses = curriculum.get("courses") or []
    if len(courses) != 1 or courses[0].get("id") != "programming-shortest-course" or courses[0].get("numbers") != EXPECTED_COURSE:
        raise ValueError("Shortest course must match the specified 27-question order")
    course = {**courses[0], "questions": [by_number[number] for number in EXPECTED_COURSE]}
    return genres, course


def main() -> int:
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    if data.get("question_count") != 330:
        raise ValueError("Expected exactly 330 imported video questions")
    explanation_data = json.loads(EXPLANATIONS_PATH.read_text(encoding="utf-8"))
    explanations = explanation_data.get("questions") or {}
    genres, course = load_curriculum(data, explanations)
    fields = []
    for field in json.loads(CURRICULUM_PATH.read_text(encoding="utf-8"))["fields"]:
        fields.append({
            **field,
            "genres": [genre for genre in genres if genre["field_id"] == field["id"]],
        })
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    if OUTPUT_DIR.resolve() != (ROOT / "archive").resolve():
        raise RuntimeError(f"Unexpected output directory: {OUTPUT_DIR.resolve()}")
    for old_page in OUTPUT_DIR.glob("*.html"):
        old_page.unlink()
    for obsolete_data in (OUTPUT_DIR / "filter-data.json",):
        obsolete_data.unlink(missing_ok=True)
    (OUTPUT_DIR / "index.html").write_text(clean_html(archive_index(fields, course)), encoding="utf-8")
    generated_pages = ["archive/index.html"]
    for genre in genres:
        path = f"archive/{genre['id']}.html"
        (ROOT / path).write_text(clean_html(genre_page(genre, genres)), encoding="utf-8")
        generated_pages.append(path)
    course_path = f"archive/{course['id']}.html"
    (ROOT / course_path).write_text(clean_html(course_page(course, genres)), encoding="utf-8")
    generated_pages.append(course_path)
    field_counts = {str(field["id"]): sum(len(genre["questions"]) for genre in field["genres"]) for field in fields}
    genre_counts = {str(genre["id"]): len(genre["questions"]) for genre in genres}
    report = {
        "generated_on": date.today().isoformat(),
        "generator": "scripts/generate_video_pages.py",
        "source": "data/video-questions.json",
        "curriculum_source": "data/video-curriculum.json",
        "question_count": 330,
        "video_count": sum(len(question["videos"]) for section in data["sections"] for question in section["questions"]),
        "field_counts": field_counts,
        "genre_counts": genre_counts,
        "genre_pages": [f"archive/{genre['id']}.html" for genre in genres],
        "course_pages": [course_path],
        "learning_pages": generated_pages,
        "course_question_numbers": EXPECTED_COURSE,
        "explanation_source": "data/video-explanations.json",
        "explanation_count": 330,
        "explanation_text_published": True,
        "explanation_reference_exceptions": [],
        "video_keyword_feature": False,
        "youtube_direct_links_published": False,
        "video_viewer_aspect_ratio": "9:16",
        "programming_code_blocks": sum(1 for genre in genres if genre["field_id"] == "programming" for question in genre["questions"] if question_parts(question, str(genre["id"]))[1]),
        "trace_program_count": len(trace_programs()),
        "trace_link_count": len(trace_programs()) + len(course['questions']),
        "flowchart_link_count": len(trace_programs()) + len(course['questions']),
    }
    sitemap = ROOT / "sitemap.html"
    items = ['<li><a href="./archive/">解説動画一覧</a><span>330問・5分野・49テーマ</span></li>']
    for entry in [*genres, {**course, "field_label": "プログラミング"}]:
        items.append(f'<li><a href="./archive/{e(entry["id"])}.html">{e(entry["field_label"])}｜{e(entry["label"])}</a><span>{len(entry["questions"])}問</span></li>')
    sitemap.write_text(re.sub(r'(VIDEO QUESTIONS</p>)<h2>.*?</ul>',
                              r'\1<h2>解説動画・5分野49テーマ</h2><ul>' + "".join(items) + "</ul>",
                              sitemap.read_text(encoding="utf-8"), count=1), encoding="utf-8")
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"questions=330 genres={len(genres)} course_questions={len(course['questions'])} pages={len(generated_pages)} videos={report['video_count']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
