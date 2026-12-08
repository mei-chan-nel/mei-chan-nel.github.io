"""Adapt No.005 Q2B's greenhouse control problem and its independent responses."""
from copy import deepcopy
from pathlib import Path

from lxml import etree, html

from mock_exam_004_tables import append_verdict_table

SOURCE = Path(__file__).resolve().parents[1] / 'mock-exams/exams/005/1/source'
CIRCLES = '⓪①②③④⑤⑥⑦⑧⑨'
WIDTH = str.maketrans('ＡＢＣＫＰ', 'ABCKP')


def read(kind):
    file = SOURCE / f'Q2B_005_{kind}_v1.3.0.html'
    document = html.fromstring(file.read_bytes())
    for node in document.find('body').iter():
        if node.text:
            node.text = node.text.translate(WIDTH)
        if node.tail:
            node.tail = node.tail.translate(WIDTH)
    for node in document.xpath('//header|//footer|//div[@class="running"]'):
        node.drop_tree()
    return document


def answer_key(document):
    table, = document.xpath('//table[@id="key"]')
    labels = table.xpath('./thead/tr/th[position()>1]/text()')
    questions, answers, points = [row.xpath('./td/text()') for row in table.xpath('./tbody/tr')]
    fields, scoring = [], []
    for number, (label, question, answer, score) in enumerate(
            zip(labels, questions, answers, points, strict=True), 1):
        field_id = 'q2b-' + label
        if answer in CIRCLES:
            value = str(CIRCLES.index(answer))
            options = {'type': 'choice', 'choices': []}
        else:
            assert len(answer) == 1 and answer in '0123456789'
            value = answer
            options = {'type': 'text', 'maxLength': 1, 'allowed': '0123456789'}
        fields.append({'id': field_id, 'sectionId': 'q2b', 'label': label, **options})
        scoring.append({'id': unit_id(number), 'sectionId': 'q2b', 'question': int(question),
                        'fields': [field_id], 'maxPoints': int(score),
                        'rule': {'kind': 'exact', 'patterns': [[value]]}})
    return fields, scoring


def unit_id(number):
    return f'q2b-{number:02}'


def context(blocks, *numbers):
    for block in blocks:
        ids = block.get('data-reading-for', '').split()
        block.set('data-reading-for', ' '.join(dict.fromkeys(ids + [unit_id(n) for n in numbers])))


def bind_problem(document, fields):
    document.find('.//main').drop_tag()
    for article in document.xpath('//article'):
        article.drop_tag()
    first, second, third, last = document.xpath('//body/section')
    first[0].text = '第2問B　次の文章を読み，後の問い（問1～問4）に答えよ。（配点15）'
    first.remove(first[1])
    for prompt in document.xpath('//strong[@class="qno"]'):
        prompt.tag = 'span'
        prompt.attrib.clear()
        prompt.set('data-question-number', 'true')
        prompt.tail = '　' + prompt.tail
        prompt.getparent().set('class', 'exam-question')
    for node in document.xpath('//b[@class="blank digit"]'):
        node.tail = (node.tail or '').replace('数字をマークせよ', '数字を答えよ')
    # Ask B and C separately so the explanation for B ends before C's response.
    q4_header = last[0]
    for child in list(q4_header)[1:]:
        q4_header.remove(child)
    q4_header[0].tail = '　次の文章を読み，後の問いに答えよ。'
    combined = last[4]
    method_b, blank_b, method_c, blank_c = list(combined)
    combined.text = '表1の6回の判定でカーテンの状態が変わる回数を考える。'
    blank_b.tail = '回である。'
    separate = etree.Element('p')
    combined.addnext(separate)
    separate.extend((method_c, blank_c))

    by_label = {field['label']: field for field in fields}
    for node in document.xpath('//*[contains(concat(" ",@class," "), " blank ")]'):
        label = node.text_content()
        node.set('data-field', by_label[label]['id'])
        node.set('data-original', label)
    for group in document.xpath('//div[@data-for]'):
        field = by_label[group.attrib.pop('data-for')]
        for item in group.xpath('.//*[@data-choice]'):
            value = item.attrib.pop('data-choice')
            if item.tag == 'tr':
                fan, temp = item.xpath('./td/text()')
                text = f'換気扇：{fan}，端末：{temp}'
            else:
                text = item[1].text_content()
            item.set('data-choice-fields', field['id'])
            item.set('data-choice-value', value)
            field['choices'].append({'value': value, 'text': text})

    for n, node in enumerate((first[5], second[0], second[4], third[0],
                              last[0], separate, separate.getnext()), 1):
        node.set('data-reading-units', unit_id(n))
    context(list(first), 1)
    context(list(second)[:3], 2, 3)
    context([second[3]], 2)
    context(list(second)[4:], 3)
    context(list(third), 4)
    context(list(last)[:4], 5, 6, 7)
    context([combined], 5)
    context([separate], 6)
    context(list(last)[6:], 7)
    # Browser wraps tables only when needed. Diagrams scale with their paper column.
    for wrapper in document.xpath('//div[@class="fig-scroll" or @class="matrix-wrap"]'):
        wrapper.drop_tag()
    # The source's table wrapper for Q4 carried shared reading context before unwrapping.
    context(document.xpath('//table[@id="input11"]'), 5, 6, 7)


def add_prose(unit, *lines):
    for line in lines:
        etree.SubElement(unit, 'p').text = line


def trace(unit, source_table, rows, caption):
    tab = deepcopy(source_table)
    tab.attrib.pop('id', None)
    tab.find('caption').text = caption
    for n, row in enumerate(tab.xpath('./tbody/tr')):
        if n not in rows:
            row.getparent().remove(row)
    unit.append(tab)


def verdicts(unit, correct, reasons):
    append_verdict_table(unit, [(CIRCLES[i], '正' if i == correct else '誤', reason)
                                for i, reason in enumerate(reasons)])


def adapt_solution(document):
    table_a, = document.xpath('//table[@id="traceA"]')
    table_c, = document.xpath('//table[@id="traceC"]')
    body = document.find('body')
    for child in list(body):
        body.remove(child)
    main = etree.SubElement(body, 'main', {'class': 'solution'})
    units = [etree.SubElement(main, 'section', {'class': 'explanation-unit',
                                                'data-reading-units': unit_id(i)})
             for i in range(1, 8)]

    add_prose(units[0], '図1で，換気扇を動かす経路と，記録を端末に届ける経路を別々にたどる。')
    verdicts(units[0], 2, [
        '室温31 ℃は制御装置に伝わるため，換気扇は停止したままではない。',
        '換気扇は運転を始める。また，通信路Pが途切れているため，新しい31 ℃の記録は端末に届かない。',
        'センサー・制御装置・換気扇を結ぶ経路は正常で，31 ℃は運転の基準の30 ℃以上である。端末には，最後に届いた28 ℃の記録が残る。',
        '換気扇は運転するが，新しい記録は通信路Pを通れず，端末に31 ℃は表示されない。',
    ])
    add_prose(units[1], '測定照度が60 klx以上なら「閉」，60 klx未満なら「開」と書き出す。測定時と判定直後の状態が違うときだけ，1回と数える。')
    trace(units[1], table_a, {0, 1, 2}, '図2の測定時と判定直後の状態')
    add_prose(units[1], '状態が変わったのは10時5分，10分，15分，20分の4回である。最後の10時25分は48 klxで「開」と判定するが，既に開いているので数えない。')

    add_prose(units[2], '開放時照度は，カーテンが開いているときは測定値のまま，閉じているときは測定値の2倍である。比較には，判定直後ではなく測定時の状態を使う。',
              '10時5分は開いているので64 klx，10分は閉じているので32×2＝64 klxで，前者の2時刻では変化しない。15分は64 klx，20分は24×2＝48 klxで，後者では低くなる。これに合うのは①である。')
    add_prose(units[3], 'カーテンを閉じているとき，測定照度は開放時照度の半分になる。開放時照度が60 klxなら測定照度は30 klxである。このとき開けないようにするには，開ける基準を L＜30 とする。L＝30 では「L 以下」に当てはまり，開いてしまう。',
              '開放時照度が48 klxなら，測定照度は24 klxである。このとき必ず開けるには L≧24 が必要である。両方を満たす範囲は24≦L＜30となる。')
    verdicts(units[3], 1, [
        '20では，測定照度が24 klxのときに開かず，条件（b）を満たさない。',
        '26は24以上30未満なので，どちらの条件も満たす。',
        '34では，測定照度が30 klxのときにも開いてしまい，条件（a）を満たさない。',
        '50でも，測定照度が30 klxのときに開いてしまい，条件（a）を満たさない。',
    ])
    add_prose(units[4], '方法Bは，開いているときに60 klx以上なら閉じ，閉じているときに26 klx以下なら開く。表1の測定値を左から順に当てはめる。')
    trace(units[4], table_c, {0, 1}, '方法Bの測定時と判定直後の状態')
    add_prose(units[4], '状態が変わるのは11時，11時5分，10分，15分，25分の5回。11時20分の48 klxでは，開いているカーテンを閉じる条件を満たさない。')
    add_prose(units[5], '方法Cは，閉じている間に26 klx以下を2回続けて測った時点で開ける。表の「―」は開いているため連続回数を数えないことを表す。')
    trace(units[5], table_c, {2, 3, 4}, '方法Cの連続回数と判定直後の状態')
    add_prose(units[5], '11時5分の24 klxは1回目で，10分の36 klxで連続回数は0に戻る。15分と20分に24 klxが続くので，20分に開く。11時と25分に閉じた分も合わせて3回である。')
    add_prose(units[6], '閉じた状態で測定照度が26 klx以下になったとき，方法Bは1回目で開き，方法Cは2回続くまで開かない。暗い時間の長さを分けて比較する。')
    verdicts(units[6], 2, [
        '一時的に暗くなると方法Bは開き，次に日差しが戻ると閉じるので，開閉を抑えられる側ではない。',
        '一時的な暗さで閉じたままなのは方法Cであり，暗さが続くときに先に開くのは方法Bである。両方の比較が逆である。',
        '方法Cは1回だけの暗さでは開かず，頻繁な開閉を抑える。暗さが続くと，方法Bは方法Cより1回の測定分（5分）早く開く。',
        '方法Cは暗さを2回続けて確かめるため，暗さが続くときに方法Bより早く開くことはない。',
    ])


def make():
    problem, solution = read('problem'), read('answers')
    fields, scoring = answer_key(solution)
    bind_problem(problem, fields)
    adapt_solution(solution)
    return problem, solution, fields, scoring
