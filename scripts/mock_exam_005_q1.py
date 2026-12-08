"""Adapt the ten question sheets and bind No.005 Q1's nine grading units."""
from pathlib import Path
import re

from lxml import etree, html

from mock_exam_004_tables import append_verdict_table

OUT = Path(__file__).resolve().parents[1] / "mock-exams/exams/005/1"
SOURCE = OUT / "source"
CIRCLES = "⓪①②③④⑤⑥⑦⑧⑨"

# ク and ケ ask about different exchanges in the same figure, in that order.
KEY = (
    ("ア", "2", 2, 1), ("イ", "3", 2, 1),
    ("ウ", "2", 2, 2), ("エ", "3", 2, 2), ("オ", "2", 2, 2),
    ("カ", "4", 2, 3), ("キ", "2", 3, 3),
    ("クケ", "13", 2, 4), ("コ", "1", 3, 4),
)


def unit(number):
    return f"q1-{number:02d}"


def context(nodes, *numbers):
    for node in nodes:
        node.set("data-reading-for", " ".join(unit(n) for n in numbers))


def blank_fields(doc, fields):
    for blank in doc.xpath('//span[contains(concat(" ", @class, " "), " blank ")]'):
        label = blank.text_content().strip()
        for child in list(blank):
            blank.remove(child)
        blank.text = label
        blank.set("class", "blank")
        blank.set("data-original", label)
        blank.set("data-field", fields[label]["id"])
    for join in doc.xpath('//span[@class="join"]'):
        join.text = " "
        join.drop_tag()


def bind_choice_lists(doc, fields):
    lists = doc.xpath('//ol[starts-with(@class, "choiceitems")]')
    assert len(lists) == len(KEY)
    for (labels, _, _, _), choices in zip(KEY, lists):
        field_ids = " ".join(fields[label]["id"] for label in labels)
        for index, item in enumerate(choices.xpath("./li")):
            mark, description = item.xpath("./span")
            assert mark.text == CIRCLES[index]
            value = str(index)
            item.set("data-choice-fields", field_ids)
            item.set("data-choice-value", value)
            for label in labels:
                fields[label]["choices"].append({"value": value, "text": description.text_content().strip()})


def export_diagrams(doc, raw):
    """Keep source SVG casing and the full descriptions for screen readers."""
    figures = doc.xpath("//figure")
    svg_sources = re.findall(rb"<svg\b.*?</svg>", raw, flags=re.S)
    assert len(figures) == len(svg_sources) == 3
    (OUT / "assets").mkdir(exist_ok=True)
    for i, (figure, svg) in enumerate(zip(figures, svg_sources), 1):
        name = f"q1-figure-{i}.svg"
        xml = etree.fromstring(svg)
        alt = " ".join(xml.xpath('./*[local-name()="title" or local-name()="desc"]/text()'))
        (OUT / "assets" / name).write_bytes(svg + b"\n")
        caption, = figure.xpath("./figcaption")
        for child in list(figure):
            if child is not caption:
                figure.remove(child)
        caption.addprevious(etree.Element("img", src="assets/" + name, alt=alt,
                                           width=xml.get("width"), height=xml.get("height")))


def problem(fields):
    raw = (SOURCE / "Q1_005_problem.htm").read_bytes()
    doc = html.fromstring(raw)
    body = doc.find("body")
    pages = doc.xpath("//main/section")
    for node in list(body):
        body.remove(node)
    for sheet in pages:
        blocks = list(sheet.find("div"))
        for node in list(sheet):
            sheet.remove(node)
        sheet.extend(blocks)
        body.append(sheet)
    pages[0][0].drop_tree()  # The common PDF writer prints the subject title.
    pages[0][0].tag = "h1"
    for instruction in doc.xpath("//h2"):
        instruction.tag = "p"
        instruction.set("class", "exam-question")

    export_diagrams(doc, raw)
    blank_fields(doc, fields)
    bind_choice_lists(doc, fields)

    # The final unit spans pages 9 and 10. Mark its introduction only once.
    for i, sheet in enumerate(pages, 1):
        number = min(i, 9)
        if i <= 9:
            sheet[0].set("data-reading-units", unit(number))
        context(sheet, number)
    context(list(pages[0])[:2], 1, 2)
    context(list(pages[2])[:4], 3, 4, 5)
    context(list(pages[3])[:2], 4, 5)
    context(list(pages[5])[:4], 6, 7)
    context(list(pages[7])[:3], 8, 9)
    return doc


def explanation():
    doc = html.fromstring((SOURCE / "Q1_005_answers.htm").read_bytes())
    pages = doc.xpath("//main/section")
    body = doc.find("body")
    for node in list(body):
        body.remove(node)
    main = etree.SubElement(body, "main", {"class": "solution"})
    # Select the teaching material after each key; the opening marks table and
    # running headings are replaced by the exam-wide solution presentation.
    blocks = [(1, 2, 4), (2, 2, 4), (3, 2, 4), (3, 5, 7), (4, 2, 9),
              (5, 2, 4), (5, 5, 7), (6, 2, 4), (7, 2, 6)]
    page_blocks = [list(page.find("div")) for page in pages]
    for number, (page, start, end) in enumerate(blocks, 1):
        section = etree.SubElement(main, "section", {"class": "explanation-unit",
                                                      "data-reading-units": unit(number)})
        labels, answers, _, _ = KEY[number - 1]
        verdicts = {CIRCLES[int(answer)]: "正" for answer in answers}
        if len(labels) > 1:
            verdicts = {CIRCLES[int(answer)]: f"正（{label}）" for label, answer in zip(labels, answers)}
        for block in page_blocks[page][start:end]:
            if block.tag == "dl":
                rows = [(mark.text, verdicts.get(mark.text, "誤"), reason.text_content().strip())
                        for mark, reason in zip(block.xpath("./dt"), block.xpath("./dd"))]
                append_verdict_table(section, rows)
            else:
                section.append(block)
    return doc


def make():
    fields = {}
    scoring = []
    for n, (labels, answers, points, question) in enumerate(KEY, 1):
        for label in labels:
            fields[label] = {"id": "q1-" + label, "sectionId": "q1", "label": label,
                             "type": "choice", "choices": []}
        scoring.append({"id": unit(n), "sectionId": "q1", "question": question,
                        "fields": [fields[label]["id"] for label in labels], "maxPoints": points,
                        "rule": {"kind": "exact", "patterns": [list(answers)]}})
    return problem(fields), explanation(), list(fields.values()), scoring
