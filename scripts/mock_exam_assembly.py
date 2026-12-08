"""Build the screen and print materials for independently authored exam sections."""
import copy
import hashlib
import json
import re

from lxml import etree, html

from mock_exam_002_tables import align_tables
from mock_exam_editorial import bold_question_numbers, clean_screen_chrome
from normalize_mock_exam_solutions import build as normalize_solutions


def prepare(document, sid, title, kind, number):
    body = document.find("body")
    body.set("data-section", sid)
    clean_screen_chrome(document)
    for element in document.xpath("//script|//iframe|//object|//embed|//base|//form|//header|//footer|//nav"):
        element.drop_tree()
    for element in document.iter():
        for key, value in list(element.attrib.items()):
            if key.lower().startswith("on") or (key.endswith(("href", "src")) and value.strip().lower().startswith("javascript:")):
                del element.attrib[key]
    for style in document.xpath("//style"):
        style.text = re.sub(r"@font-face\s*\{[^}]*\}", "", style.text or "", flags=re.I)
    for e in document.xpath("//*[@data-field]"):
        previous = e.getprevious()
        if previous is None:
            parent = e.getparent()
            parent.text = (parent.text or "").rstrip(" ") + " "
        else:
            previous.tail = (previous.tail or "").rstrip(" ") + " "
        e.tail = " " + (e.tail or "").lstrip(" ")

    head = document.find("head")
    head.find("title").text = f"No.{number}　{title}　{'問題' if kind == 'problem' else '正答・解説'}"
    etree.SubElement(head, "meta", name="robots", content="noindex, follow")
    if kind == "problem":
        heading, = body.xpath(".//h1[1]")
        label = " ".join(heading.text_content().split())
        assert label.startswith(title), (sid, label)
        for child in list(heading):
            heading.remove(child)
        heading.set("class", "exam-section-heading")
        heading.text = None
        section_number = etree.SubElement(heading, "span", {"class": "exam-section-number"})
        section_number.text = title
        section_number.tail = "　" + label[len(title):].strip()
        bold_question_numbers(document)
    align_tables(document)


def write_material(document, name, kind, title, screen, folder, stylesheet, join_first):
    d = copy.deepcopy(document)
    if join_first and screen and name == "q1.html":
        # The booklet starts branch b on a new page. Keep the existing
        # on-screen grouping of the two branches of question 1.
        first, second = d.findall("body/section")[:2]
        first.extend(list(second))
        second.getparent().remove(second)
    base = "../" if screen else ""
    for attr in ("src", "href"):
        for e in d.xpath(f"//*[@{attr}]"):
            if e.get(attr).startswith("assets/"):
                e.set(attr, base + e.get(attr))
    for sheet in ("../../../booklet.css", stylesheet):
        etree.SubElement(d.find("head"), "link", rel="stylesheet", href=base + sheet)
    if not screen:
        for action in d.xpath('//*[contains(concat(" ",normalize-space(@class)," ")," studio-program-link ")]'):
            action.drop_tree()
        if kind == "solution":
            first = d.xpath('//*[@data-reading-units]')[0]
            heading = etree.Element("h1", {"class": "solution-section-heading"})
            heading.text = f"{title}　正答・解説"
            first.addprevious(heading)
    folder = folder / "screen" if screen else folder
    (folder / name).write_text("<!doctype html>\n" + html.tostring(d, encoding="unicode") + "\n")


def build(folder, sections, *, join_first=False):
    number = folder.parent.name
    (folder / "screen").mkdir(exist_ok=True)
    exam = {"schemaVersion": 1, "id": number, "version": int(folder.name), "title": f"情報Ⅰ 実戦演習 No.{number}",
            "durationSeconds": 3600, "maxPoints": 100, "sections": [], "fields": [], "scoring": []}
    for sid, title, points, problem, solution, version, make in sections:
        p, s, fields, scoring = make()
        assert sum(u["maxPoints"] for u in scoring) == points, sid
        exam["fields"].extend(fields)
        exam["scoring"].extend(scoring)
        section = {"id": sid, "title": title, "maxPoints": points}
        if version:
            section["sourceVersion"] = version
        for kind, source, doc in (("problem", problem, p), ("solution", solution, s)):
            name = sid + ("-solution" if kind == "solution" else "") + ".html"
            prepare(doc, sid, title, kind, number)
            for screen in (False, True):
                write_material(doc, name, kind, title, screen, folder, f"no{number}.css", join_first)
            section[kind] = name
            section["screen" + kind.capitalize()] = "screen/" + name
            section["source" + kind.capitalize()] = "source/" + source
            checksum = hashlib.sha256((folder / "source" / source).read_bytes()).hexdigest()
            section["sourceSha256" if kind == "problem" else "solutionSha256"] = checksum
        exam["sections"].append(section)
    manifest = folder / "exam.json"
    manifest.write_text(json.dumps(exam, ensure_ascii=False, indent=2) + "\n")
    normalize_solutions([manifest])
