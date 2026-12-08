"""Map the six lost-property questions to the reader, print booklet and score sheet."""
from pathlib import Path

from lxml import etree, html

from mock_exam_004_tables import append_verdict_table

SOURCE = Path(__file__).resolve().parents[1] / "mock-exams/exams/005/1/source"
CIRCLES = "⓪①②③④⑤⑥⑦⑧⑨"
WIDTH = str.maketrans("０１２３４５６７８９ａｂ", "0123456789ab")

PAPER_STYLE = """
p { margin: .65em 0; }
p.lead, p.ask { text-indent: 1em; }
p.subquestion { text-indent: 0; }
table { width: 100%; border-collapse: collapse; margin: 1em auto; }
caption { text-align: center; font-weight: 600; padding-bottom: .3em; }
th, td { border: 1px solid #555; padding: .25em .45em; text-align: center; }
body[data-section="q2a"] .txtleft { text-align: left !important; }
ol.choices { list-style: none; padding-left: 1em; }
ol.choices li { display: grid; grid-template-columns: 1.4em 1fr; align-items: baseline; gap: .45em; }
body[data-section="q2a"] .altable th:first-child { white-space: nowrap; width: 1%; }
"""


def document():
    doc = html.fromstring('<html lang="ja"><head><meta charset="utf-8"><title></title></head><body></body></html>')
    etree.SubElement(doc.find("head"), "style").text = PAPER_STYLE
    return doc


def source(kind):
    doc = html.fromstring((SOURCE / f"Q2A_No005_{kind}.html").read_bytes())
    for node in doc.find("body").iter():
        if node.text:
            node.text = node.text.translate(WIDTH)
        if node.tail:
            node.tail = node.tail.translate(WIDTH)
    return doc


def register_options(field, group):
    """Keep table headings with each value when the picker reflows the choices."""
    if group.tag == "table":
        headers = [th.text_content() for th in group.xpath("./thead/tr/th")[1:]]
        options = [(row, "、".join(f"{key}：{value.text_content()}"
                  for key, value in zip(headers, row.xpath("./td"))))
                   for row in group.xpath("./tbody/tr")]
    else:
        options = [(row, row[-1].text_content()) for row in group.findall("li")]
    assert len(options) == 4
    for i, (row, label) in enumerate(options):
        assert row.text_content().strip().startswith(CIRCLES[i])
        row.set("data-choice-fields", field["id"])
        row.set("data-choice-value", str(i))
        field["choices"].append({"value": str(i), "text": label})


def material(fields, scoring):
    doc = document()
    pages = []
    for body in source("problem").xpath('//div[@class="paperbody"]'):
        page = etree.SubElement(doc.find("body"), "section", {"class": "sheet"})
        page.extend(list(body))
        pages.append(page)

    heading, intro = pages[0][:2]
    heading.clear()
    heading.text = "第2問A　次の文章を読み，後の問い（問1～問4）に答えよ。（配点15）"
    pages[0].remove(intro)
    for task in doc.xpath('//strong[@class="tasknum"]'):
        if task.text.startswith("問"):
            task.set("data-question-number", "true")
            task.getparent().set("class", "exam-question")
        task.tail = "　" + (task.tail or "").lstrip()
    for wrapper in doc.xpath('//span[@class="marktail"]'):
        wrapper.drop_tag()

    asks = doc.xpath('//*[@data-answer]')
    assert len(asks) == len(fields)
    for field, ask in zip(fields, asks):
        blank, = ask.xpath('.//span[@class="mark"]')
        assert blank.text == ask.attrib.pop("data-answer") == field["label"]
        blank.set("data-field", field["id"])
        blank.set("data-original", field["label"])
        register_options(field, ask.getnext())

    # Page 3b starts at its introductory paragraph, before Table 2. Later shared
    # stems can be included in a focused problem without duplicating them on mobile.
    starts = [pages[0][3], pages[1][0], asks[2], pages[2][0], pages[2][3], pages[3][0]]
    for unit, start in zip(scoring, starts):
        start.set("data-reading-units", unit["id"])
    group = 0
    for page in pages:
        for node in page:
            if node in starts:
                group = starts.index(node)
            node.set("data-reading-for", scoring[group]["id"])
    common = " ".join(unit["id"] for unit in scoring)
    for node in pages[0][:3]:
        node.set("data-reading-for", common)
    # Question 2's table is also cited by Question 3b.
    pair = " ".join(scoring[i]["id"] for i in (1, 2))
    pages[1][0].set("data-reading-for", pair)
    pages[1][1].set("data-reading-for", pair + " " + scoring[4]["id"])
    pages[2][0].set("data-reading-for", " ".join(scoring[i]["id"] for i in (3, 4)))
    return doc


def make():
    original = source("answers")
    doc = document()
    main = etree.SubElement(doc.find("body"), "main", {"class": "solution"})
    key = original.xpath('//table[@class="keytable"]')[0]
    questions, answers, points = [[c.text_content() for c in r.findall("td")]
                                 for r in key.xpath("./tbody/tr")]
    headings = original.xpath("//h3[@data-solution]")
    labels = [c.text_content() for c in key.xpath("./thead/tr/th")[1:]]
    assert labels == [h.get("data-solution") for h in headings] == list("アイウエオカ")

    fields, scoring = [], []
    for i, heading in enumerate(headings):
        fid = "q2a-" + labels[i]
        uid = f"q2a-{i + 1:02d}"
        fields.append({"id": fid, "label": labels[i], "sectionId": "q2a", "type": "choice", "choices": []})
        answer = str(CIRCLES.index(answers[i]))
        scoring.append({"id": uid, "sectionId": "q2a", "question": int(questions[i]),
                        "fields": [fid], "maxPoints": int(points[i].removesuffix("点")),
                        "rule": {"kind": "exact", "patterns": [[answer]]}})
        unit = etree.SubElement(main, "section", {"class": "explanation-unit", "data-reading-units": uid})
        # Transplant only the explanation and its working table. The booklet
        # builder supplies the shared unit headings and score labels.
        for node in list(heading.itersiblings()):
            if node.tag in ("h2", "h3"):
                break
            if node.get("class") == "reasons":
                rows = [(row[0].text_content(), row[1].text_content().removesuffix("答"),
                         row[2].text_content()) for row in node]
                assert len(rows) == 4 and [mark for mark, verdict, _ in rows if verdict == "正"] == [answers[i]]
                append_verdict_table(unit, rows)
                break
            unit.append(node)
    assert sum(unit["maxPoints"] for unit in scoring) == 15
    return material(fields, scoring), doc, fields, scoring
