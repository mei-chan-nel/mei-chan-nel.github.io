"""Import the No.005 crosswalk study, preserving the charts and choice formulas."""
import base64
from pathlib import Path

from lxml import etree, html

from mock_exam_004_tables import append_verdict_table

OUT = Path(__file__).resolve().parents[1] / "mock-exams/exams/005/1"
PROBLEM = "Q4_005_problem_v3.2.5.html"
SOLUTION = "Q4_005_explanation_v3.2.5.html"
CIRCLES = "⓪①②③"
# Kana, question, answer, points, and the decisive observation for the correct row.
KEY = (
    ("ア", 1, 1, 2, "停止等と減速等は台数・割合ともに増え，いずれもしない車は両方とも減った。"),
    ("イ", 1, 2, 2, "映像を見て，渡ろうとする歩行者がいたときの接近車を分母に，そのうち道を譲った車を分子にする。"),
    ("ウ", 2, 3, 2, "南側の上昇幅は約28.6ポイントで，北側の約11.1ポイントを上回る。"),
    ("エ", 2, 1, 3, "二つの横断歩道は同じ道にあり，南側で減速した車はその後北側も通る可能性がある。"),
    ("オ", 3, 1, 2, "各地点の優先割合に，対象車のうちその地点の車が占める割合を掛けて足す。"),
    ("カ", 3, 2, 3, "試験設置中の実線を，試験設置前と同じ横軸43.75％で読むと，点「え」の約75％になる。"),
    ("キ", 3, 0, 2, "優先割合が高い南側の車の構成比が増すと，南北を合わせた優先割合は南側の値に近づく。"),
    ("ク", 4, 3, 2, "南行きだけが三つの時期を通じて上がり続けた。"),
    ("ケ", 4, 1, 3, "本設置後はどちらの方向でも71.4％を上回るため，合わせた割合も71.4％を上回る。"),
    ("コ", 4, 3, 2, "152票は回収した218票の半数を超える。未回収票の回答は分からないので，Ⅰだけが言える。"),
    ("サ", 4, 1, 2, "場所・集計対象・指標を図4とそろえて初めて，後日の値と同じ基準で比較できる。"),
)
STYLE = """
p { margin: .75em 0; }
figure { margin: .85em auto; text-align: center; }
figure img { display: block; width: 100%; max-width: 580px; height: auto; margin: auto; }
figcaption, caption { text-align: center; margin: .35em 0; line-height: 1.5; }
table { border-collapse: collapse; margin: .65em auto; font-variant-numeric: tabular-nums; }
th, td { padding: .25em .55em; border: 1px solid #666; text-align: center; }
.choices, .statements { list-style: none; padding: 0; margin: .65em 0 1em; }
.choices li, .statements li { display: grid; grid-template-columns: 1.6em minmax(0,1fr);
  align-items: baseline; margin: .3em 0; line-height: 1.7; text-align: left; }
.compact ol { display: flex; flex-wrap: wrap; gap: .2em 1.3em; }
.compact ol li { margin: 0; }
.formula-choices ol { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .6em; }
.subq { display:inline-block; font-weight: bold; margin-inline-end: .75em; }
.exam-source { font-size: .9em; }
@media (max-width: 450px) { .formula-choices ol { grid-template-columns: 1fr; } }
@media print { figure, table, li { break-inside: avoid; } }
"""


def unit(number):
    return f"q4-{number:02d}"


def context(elements, *numbers):
    for element in elements:
        units = element.get("data-reading-for", "").split() + [unit(n) for n in numbers]
        element.set("data-reading-for", " ".join(dict.fromkeys(units)))


def document(filename):
    source = html.fromstring((OUT / "source" / filename).read_bytes())
    result = html.fromstring('<html lang="ja"><head><meta charset="utf-8">'
                             '<meta name="viewport" content="width=device-width, initial-scale=1">'
                             '<title></title></head><body></body></html>')
    etree.SubElement(result.find("head"), "style").text = STYLE
    return source, result


def extract_charts(source):
    assets = OUT / "assets"
    assets.mkdir(exist_ok=True)
    for n, image in enumerate(source.xpath("//figure/img"), 1):
        prefix, encoded = image.get("src").split(",", 1)
        assert prefix == "data:image/svg+xml;base64"
        svg = etree.fromstring(base64.b64decode(encoded))
        for metadata in svg.xpath('//*[local-name()="metadata"]'):
            metadata.getparent().remove(metadata)
        assert not svg.xpath('//*[local-name()="script" or local-name()="foreignObject"]')
        for node in svg.iter():
            for name, value in node.attrib.items():
                assert not name.lower().startswith("on")
                if etree.QName(name).localname == "href":
                    assert value.startswith("#")
        path = Path("assets") / f"q4-fig{n}.svg"
        (OUT / path).write_bytes(etree.tostring(svg, encoding="utf-8"))
        image.set("src", str(path))
        _, _, width, height = map(float, svg.get("viewBox").split())
        image.set("width", str(round(width * 4)))
        image.set("height", str(round(height * 4)))


def inline_math(node):
    # The answer palette uses plain text, so preserve division and grouping.
    if node.tag == "mfrac":
        return f"({inline_math(node[0])}) / ({inline_math(node[1])})"
    if len(node):
        return "".join(inline_math(child) for child in node)
    return node.text or ""


def make_problem():
    source, result = document(PROBLEM)
    extract_charts(source)
    main = source.find(".//main")
    heading = html.Element("h1")
    heading.text = "第4問　次の文章を読み，後の問い（問1～4）に答えよ。（配点 25）"
    intro = [heading, *list(main)[3:6]]
    credit = main.find('p[@class="exam-source"]')
    context(intro, *range(1, 12))

    # Source block offsets before each choice group, excluding its preceding heading.
    ranges = (((1, 6), (6, 9)), ((1, 6), (6, 8)),
              ((1, 6), (6, 10), (10, 12)), ((1, 6), (6, 8), (8, 14), (14, 16)))
    fields, scoring, blocks = [], [], []
    for section, spans in zip(main.findall("section"), ranges, strict=True):
        items = list(section)
        items[1].text = items[0].text + "　" + items[1].text
        if items[0].text == "問4":
            items[1].text += "次の問い（a・b）に答えよ。"
        items[1].set("class", "exam-question")
        blocks.append(items)
        for start, end in spans:
            n = len(fields) + 1
            label, q, correct, points, _ = KEY[n - 1]
            group = items[start:end]
            bank = group[-1]
            assert bank.get("id") == f"q-{label}"
            field = f"q4-{label}"
            prompt = group[-2]
            prompt.set("data-reading-units", unit(n))
            context(group, n)
            choices = []
            bank.find("ol").set("class", "choices")
            for i, row in enumerate(bank.xpath("./ol/li")):
                assert row[0].text == CIRCLES[i]
                row[0].set("class", "option-index")
                row.set("data-choice-fields", field)
                row.set("data-choice-value", str(i))
                formula = row[1].find("math")
                text = inline_math(formula) if formula is not None else row[1].text_content()
                choices.append({"value": str(i), "text": text})
            assert len(choices) == 4
            fields.append({"id": field, "sectionId": "q4", "label": label, "type": "choice", "choices": choices})
            scoring.append({"id": unit(n), "sectionId": "q4", "question": q, "fields": [field],
                            "maxPoints": points, "rule": {"kind": "exact", "patterns": [[str(correct)]]}})

    for node in main.xpath('.//span[@class="box"]'):
        node.set("class", "blank")
        node.set("data-field", "q4-" + node.text)
        node.set("data-original", node.text)
    for node in main.xpath('.//div[@class="scroll"]'):
        node.set("class", "table-scroll")
    a, b, c, d = blocks
    context(a[1:4], 2)
    context(b[1:4], 4, 5, 6, 7, 9)
    context(c[1:4], 6, 7)
    context(c[6:8], 7)
    context(d[1:4], 9, 11)
    context(d[8:10], 11)
    context([credit], 11)
    pages = [intro, a[1:6], a[6:], b[1:], c[1:6], c[6:], d[1:8], [*d[8:], credit]]
    for nodes in pages:
        sheet = etree.SubElement(result.find("body"), "section", {"class": "sheet"})
        sheet.extend(nodes)
    return result, fields, scoring


def make_solution():
    source, result = document(SOLUTION)
    main = etree.SubElement(result.find("body"), "main", {"class": "solution"})
    for n, (label, _, correct, points, positive) in enumerate(KEY, 1):
        article = source.get_element_by_id("answer-" + label)
        title = article.find("h3").text_content().split()
        assert title[:2] == [label, CIRCLES[correct]] and title[-1].endswith(f"（{points}点）")
        section = etree.SubElement(main, "section", {"class": "explanation-unit", "data-reading-units": unit(n)})
        for node in article.xpath('./p[@class="basis"]|./*[@class="equation"]'):
            section.append(node)
        reasons = {row[0].text: row[1].text_content() for row in article.xpath("./ul/li")}
        assert set(reasons) == set(CIRCLES) - {CIRCLES[correct]}
        append_verdict_table(section, [
            (mark, "正" if i == correct else "誤", positive if i == correct else reasons[mark])
            for i, mark in enumerate(CIRCLES)
        ])
    return result


def make():
    problem, fields, scoring = make_problem()
    return problem, make_solution(), fields, scoring
