"""Import the library questionnaire problem, keeping one reading pair per scored blank."""
import json
import subprocess
from copy import deepcopy
from pathlib import Path

from lxml import etree, html

from mock_exam_004_tables import append_verdict_table

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'mock-exams/exams/005/1/source'
LETTERS = 'アイウエオカキクケコサシ'
CIRCLES = '⓪①②③④⑤⑥⑦⑧⑨'


def text(node):
    return ' '.join(node.text_content().split())


def unit(letter):
    return f'q3-{LETTERS.index(letter) + 1:02}'


def context(nodes, letters):
    for node in nodes:
        ids = node.get('data-reading-for', '').split() + [unit(letter) for letter in letters]
        node.set('data-reading-for', ' '.join(dict.fromkeys(ids)))


def anchor(node, letter):
    node.set('data-reading-units', unit(letter))
    context([node], letter)


def split_counts(prompt, shared):
    """The counts share printed options, but each is independently answered and scored."""
    group = deepcopy(shared)
    e, o = prompt.xpath('./span')
    e.tail = '回行われる。'
    second = html.Element('p')
    second.text = '同じ条件で，図２の (09) 行目の代入は'
    second.append(o)
    o.tail = '回行われる。'
    shared.addnext(second)
    second.addnext(group)
    for choices, keep in [(shared, 'エ'), (group, 'オ')]:
        legend = choices.find('legend')
        legend.clear()
        legend.set('class', 'choice-title')
        span = etree.SubElement(legend, 'span', {'class': 'blank'})
        span.text, span.tail = keep, 'の解答群'
    return second, group


def option_values(problem):
    choices = {}
    for group in problem.xpath('//fieldset|//div[contains(@class,"direct-answers")]'):
        if group.tag == 'fieldset':
            letter = text(group.find('legend')[0])
        else:
            letter = group.get('aria-label')[0]
        options = []
        for i, row in enumerate(group.xpath('.//div[@class="option"]')):
            assert text(row[0]) == CIRCLES[i]
            label = ' ／ '.join(text(line) for line in row[1]) if letter == 'ク' else text(row[1])
            options.append(label)
            row.set('data-choice-fields', 'q3-' + letter)
            row.set('data-choice-value', str(i))
        choices[letter] = options
    positions = problem.xpath('//figure//div[@class="insert-row"]')
    labels = ['(04)と(05)の間（組合せごと）', '(05)と(06)の間（回答者ごと）',
              '(06)と(07)の間（欄ごと）', '(09)の繰り返しを終えた後・(10)の前']
    assert len(positions) == len(labels)
    for i, row in enumerate(positions):
        row.set('data-choice-fields', 'q3-コ')
        row.set('data-choice-value', str(i))
    choices['コ'] = labels
    return choices


def problem_material(d):
    d.xpath('//p[@class="paperlabel"]')[0].drop_tree()
    heading = d.xpath('//h1/strong')[0]
    heading.text = '第3問'
    heading.tail = '　次の文章を読み，後の問い（問1～4）に答えよ。（配点 25）'
    for i, label in enumerate(d.xpath('//p[@class="qtitle"]/strong'), 1):
        label.text = f'問{i}'
    first, second, third, fourth, fifth, sixth = [
        list(box) for box in d.xpath('//div[@class="page-body"]')
    ]
    second_prompt, second_group = split_counts(second[7], second[8])

    # The six-row sample, algorithm and options fit together on the question 2
    # sheet. Start the two separately scored counts on a fresh sheet.
    count_page = html.Element('section', {'class': 'page'})
    wrap = etree.SubElement(count_page, 'div', {'class': 'page-body'})
    second[0].getparent().getparent().addnext(count_page)
    for node in [second[7], second[8], second_prompt, second_group]:
        wrap.append(node)

    for blank in d.xpath('//span[contains(concat(" ",@class," ")," blank ")]'):
        letter = text(blank)
        assert letter in LETTERS
        blank.set('data-original', letter)
        blank.set('data-field', 'q3-' + letter)
        if blank.xpath('ancestor::figure'):
            blank.set('data-display', 'content')
        if blank.tail:
            blank.tail = blank.tail.replace('数字をマークせよ', '数字を答えよ')

    # Every anchor starts the material for its own answer; shared prerequisites
    # remain available when the reader opens that single unit on its own.
    anchors = [first[3], first[5], second[0], second[7], second_prompt,
               third[0], fourth[0], fourth[4], fifth[0], fifth[4], sixth[2], sixth[3]]
    for node, letter in zip(anchors, LETTERS):
        anchor(node, letter)
    context(first[:4], LETTERS)
    context(first[4:5], 'ア')
    context(first[5:], 'イ')
    context(second[:6], 'ウエオ')
    context(second[6:7], 'ウ')
    context(second[7:8], 'エオ')
    context(second[8:9], 'エ')
    context([second_prompt, second_group], 'オ')
    context(third, 'カキク')
    context(fourth[:2], 'キク')
    context(fourth[2:4], 'キ')
    context(fourth[4:], 'ク')
    context(fifth[:4], 'ケコサシ')
    context(fifth[4:] + sixth[:2], 'コサシ')
    context(sixth[2:3], 'サ')
    context(sixth[3:], 'シ')
    return option_values(d)


COUNT_EXPLANATIONS = {
    'エ': '回答欄は300人×3欄＝900個ある。(07)行目は，読み取ったテーマ番号 k が０以外のときに１回ずつ実行する。０の410欄を除くので，900−410＝490回である。',
    'オ': '(09)行目は，第１欄にテーマ番号が入っている回答者につき１回ずつ実行する。テーマ番号は左から詰めてあるので，この条件を満たす人数は「希望なし」を除いた300−20＝280人である。',
}

# Explain what each rejected expression would actually count or compare.
REASONS = {
    'イ': [
        ('⓪', '誤', 'Kaito[i] は回答者が選んだテーマ番号で，そのテーマを選んだ累計人数ではない。'),
        ('①', '誤', 'Kaito[k] は k 番目の回答者が選んだ番号で，テーマ k の累計人数を取り出せない。'),
        ('②', '誤', 'Ninzu[i] の添字は回答の順番である。今回選ばれたテーマ番号 k と一致するとは限らない。'),
        ('③', '正', 'テーマ k のこれまでの人数 Ninzu[k] を取り出し，１を加える。')],
    'ウ': [
        ('⓪・①', '誤', 'i を判定すると最初か最後の回答者だけが対象になり，その人が選んだテーマの数だけ加算してしまう。'),
        ('②', '正', '第１欄が０以外なら，一つ以上の希望がある。その第１欄を処理するときだけ加えれば１人１回になる。'),
        ('③', '誤', '第３欄が０以外の回答者だけを数えるため，希望が一つか二つの人が漏れる。'),
        ('④・⑤', '誤', 'k はテーマ番号である。１番または３番を選んだかどうかで希望者全員の人数は決められない。')],
    'カ': [
        ('⓪・①', '誤', 'k−1 は直前のテーマ番号で，それまでの最多を示さない。希望人数が50，20，30の順なら，３番目の30人は直前より多いが最多ではない。'),
        ('②', '正', '新しい候補 k の希望人数が暫定１位 zantei の人数を超えたときだけ記録を更新する。'),
        ('③', '誤', '少ない方を選び続けるので，終了時には，希望人数が最も少ないテーマの番号が残る。')],
    'キ': [
        ('⓪', '正', '１番が１位なら，初期候補の１番を上回るテーマがなく，nii にも１番が入る。'),
        ('①', '誤', '１番が１位のときは，候補が最初から１位なので３位には更新されない。'),
        ('②・③', '誤', '１番が２位のときは，１位を除くテーマの中で１番が最多であり，正しく２位が残る。')],
    'ク': [
        ('⓪', '誤', '１番が１位のときに，１位をそのまま初期候補にしてしまう。'),
        ('①', '正', '１番を調べる必要があるときは１番から始め，１番が１位のときだけ初期候補を２番にする。'),
        ('②', '誤', '２番が１位のとき，初期候補にその２番が入り，更新できなくなる。'),
        ('③', '誤', '例えば３番が１位で１番が２位なら，初期候補は２番となる。繰り返しは２番から始まるため，１番を比較できない。')],
    'コ': [
        ('⓪', '誤', '組合せを変えるときしか０に戻さないので，前の生徒の１が次の生徒に持ち越される。'),
        ('①', '正', '生徒ごとに０から始めて，三つの欄のどこかで一致したら加算まで１を保てる。'),
        ('②', '誤', '欄が変わるたびに０に戻り，第１・第２欄の一致を失う。'),
        ('③', '誤', '加算の直前に０へ戻すため，一致した生徒も数えられない。')],
    'サ': [
        ('⓪', '誤', 'テーマ番号に存在しない０まで組に含める。'),
        ('①', '誤', '同じ番号の組を調べるうえ，同じ２テーマを逆順でもう一度調べる。'),
        ('②', '誤', '逆順の重複はないが，b＝a の組を含めてしまう。'),
        ('③', '正', '常に a＜b となり，異なる二つの番号の組を１回ずつ調べられる。')],
    'シ': [
        ('⓪', '誤', 'a と b は異なるので，一つの k が両方に等しくなることはない。'),
        ('①', '正', '回答欄がどちらか一方のテーマに一致すれば ari を１にする。'),
        ('②', '誤', '対象のどちらにも一致しない値で真になり，未選択を示す０でも真になる。'),
        ('③', '誤', 'a と b は異なるので，どんな k も少なくとも片方とは異なる。この条件は常に真になる。')],
}


def add_programs(sections, solution, problem):
    figures = solution.xpath('//figure[@class="program"]')
    assert len(figures) == 4
    sample_rows = [[int(text(cell)) for cell in row[1:]] for row in
                   problem.xpath('(//table[contains(@class,"sample-response")])[1]/tbody/tr')]
    examples = 'Kibo = ' + json.dumps(sample_rows) + '\nkaitosu = 要素数(Kibo)'
    initial = ['Kaito = [4, 2, 4, 6, 4]', examples, 'Ninzu = [50, 20, 30, 10, 40, 15]', examples]
    notes = ['最初の５人の回答で実行します。', '表２の６人の回答で実行します。',
             '希望人数が全て異なる６テーマの例で実行します。', '表２の６人の回答で実行します。']
    drafts = []
    for fig, prefix in zip(figures, initial):
        lines = [prefix]
        for row in fig.xpath('.//div[@class="code-row"]'):
            depth = len(row.xpath('.//span[contains(@class,"scope-mark")]'))
            lines.append('  ' * depth + text(row.xpath('.//span[@class="statement"]')[0]))
        drafts.append({'version': 1, 'title': 'No.005 第3問 ' + text(fig.find('figcaption')),
                       'source': '\n'.join(lines), 'settings': {'indexBase': 1, 'inputs': {}}})
    urls = json.loads(subprocess.check_output(
        ['node', str(ROOT / 'scripts/mock_exam_studio_links.mjs')], input=json.dumps(drafts), text=True))
    for i, (letter, fig, url, note) in enumerate(zip('イオクシ', figures, urls, notes), 1):
        sections[letter].append(fig)
        action = etree.SubElement(sections[letter], 'p', {'class': 'studio-program-link'})
        etree.SubElement(action, 'a', {'href': url, 'data-studio-program': f'q3-fig{i}',
                          'target': '_blank', 'rel': 'noopener'}).text = 'トレースStudioで動かす'
        etree.SubElement(action, 'small').text = note


def make():
    problem = html.fromstring((SOURCE / 'Q3_005_problem_v1.7.7.html').read_bytes())
    solution = html.fromstring((SOURCE / 'Q3_005_solution_v1.7.7.html').read_bytes())
    options = problem_material(problem)
    fields, scoring = [], []
    key = solution.xpath('//table[contains(@class,"answerkey")]')[0]
    assert ''.join(text(c) for c in key.xpath('./thead/tr/th')[1:]) == LETTERS
    answers, points = ([int(text(c)) for c in row[1:]] for row in key.xpath('./tbody/tr'))
    assert answers == [4, 3, 2, 4, 1, 2, 0, 1, 3, 1, 3, 1]
    for i, letter in enumerate(LETTERS):
        fid = 'q3-' + letter
        field = {'id': fid, 'sectionId': 'q3', 'label': letter}
        if letter in 'アケ':
            field.update(type='text', allowed='0123456789', maxLength=1)
        else:
            field.update(type='choice', choices=[
                {'value': str(j), 'text': name} for j, name in enumerate(options[letter])])
        fields.append(field)
        scoring.append({'id': unit(letter), 'sectionId': 'q3', 'question': 1 if i<2 else 2 if i<5 else 3 if i<8 else 4,
                        'fields': [fid], 'rule': {'kind': 'exact', 'patterns': [[str(answers[i])]]},
                        'maxPoints': points[i]})
    main = solution.find('.//main')
    sections = {}
    for letter in LETTERS:
        section = html.Element('section', {'class': 'explanation-unit', 'data-reading-units': unit(letter)})
        if letter in COUNT_EXPLANATIONS:
            etree.SubElement(section, 'p').text = COUNT_EXPLANATIONS[letter]
        else:
            heading, = [h for h in main.findall('h3') if text(h).startswith(letter)]
            section.append(heading.getnext())
            if letter in REASONS:
                append_verdict_table(section, REASONS[letter])
        sections[letter] = section
    add_programs(sections, solution, problem)
    main.clear()
    main.set('class', 'solution')
    main.extend(sections.values())
    return problem, solution, fields, scoring
