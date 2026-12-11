"""Term data generation uses only public article content and current question tags."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import generate_term_guides as generator


class TermGenerationTest(unittest.TestCase):
    def page(self, title="Alpha", body="<h2>Heading</h2><p>Explanation <strong>body</strong>.</p>"):
        return f'''<html><head><meta name="study-atlas-term-tag" content="Alpha" />
        <link href="../../assets/term-page.css?v=1" /></head><body>
        <nav>navigation-secret</nav>
      <section class="page-hero compact-hero term-hero"><h1 id="term-heading">{title}</h1></section>
        <div id="term-explanation">{body}</div>
        <ol class="choice-list"><li>choice-secret</li></ol>
      <div class="manual-ad-slot manual-ad-slot--article" data-manual-ad>advert-secret</div>
        </body></html>'''

    def test_explanation_scope(self):
        parser = generator.ExplanationParser()
        parser.feed(self.page(body='<h2>Heading</h2><p>A<span>Ｂ</span> body<br/>tail</p><nav>nav-secret</nav><script>script-secret</script><div class="choice-list">choice-secret</div><div data-manual-ad>ad-secret</div>'))
        self.assertEqual("".join(parser.title), "Alpha")
        text = " ".join("".join(parser.body).split())
        self.assertIn("Heading", text)
        self.assertIn("AＢ body tail", text)
        self.assertNotIn("secret", text)

    def test_features_idempotent_and_new_pages_supported(self):
        first = generator.enhance_term_page(self.page())
        self.assertEqual(first, generator.enhance_term_page(first))
        self.assertEqual(first.count('data-term-page-state'), 1)
        self.assertEqual(first.count('<div data-term-article>'), 1)
        self.assertIn('advert-secret</div>\n      </div>', first)
        self.assertEqual(first.count('assets/term-state.js'), 1)
        self.assertEqual(first.count('assets/term-reader.js'), 1)
        self.assertIn('data-term-favorite', first)
        self.assertIn(f'term-page.css?v={generator.TERM_PAGE_STYLE_VERSION}', first)
        with self.assertRaises(ValueError):
            generator.enhance_term_page('<html>missing body/heading</html>')

    def test_add_update_and_multiple_question_tags(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            terms = root / 'terms'
            for slug, tag in [('alpha', 'Alpha'), ('beta', 'Beta')]:
                path = terms / slug / 'index.html'
                path.parent.mkdir(parents=True)
                path.write_text(self.page(tag).replace('content="Alpha"', f'content="{tag}"'), encoding='utf-8')
            with patch.object(generator, 'TERMS_ROOT', terms):
                pages = generator.scan_term_pages()
            data = generator.build_search_data(pages)
            self.assertEqual(set(data), {'Alpha', 'Beta'})
            self.assertNotIn('choice-secret', data['Alpha']['body'])
            pages[0].path.write_text(self.page(body='<p>Updated explanation</p>'), encoding='utf-8')
            self.assertEqual(generator.build_search_data(pages)['Alpha']['body'], 'Updated explanation')
            questions = [{'id':'q1', 'tags':['Alpha', 'Beta', 'Alpha', 'unpublished']}, {'id':'q2', 'tags':['unpublished']}]
            self.assertEqual(generator.build_question_tags(questions, pages), {'q1':['Alpha', 'Beta']})
            index = generator.render_term_list(['Beta', 'unpublished', 'Alpha'], pages)
            self.assertLess(index.index('href="./beta/"'), index.index('href="./alpha/"'))
            self.assertNotIn('href="./unpublished/"', index)

    def test_quiz_count_excludes_the_fixed_question_and_duplicate_or_invalid_candidates(self):
        questions = [
            {"id": str(index), "stem": stem, "answer_choice_id": answer, "choices": [{"choice_id": "a"}]}
            for index, (stem, answer) in enumerate([
                ("First ， question", "a"), ("Second", "a"), (" Se cond ", "a"), ("Third", "a"), ("Invalid", "b"),
            ])
        ]
        stems = generator.build_question_stems(questions, {question["id"]: ["Alpha"] for question in questions})
        quiz = '<article data-term-quiz data-answer-index="0"><h3>First、question</h3></article>'
        page = self.page().replace('<ol class="choice-list">', quiz + '<ol class="choice-list">')
        updated = generator.enhance_term_page(page, stems["Alpha"])
        self.assertIn('data-quiz-count="3"', updated)
        self.assertEqual(updated, generator.enhance_term_page(updated, stems["Alpha"]))


if __name__ == '__main__':
    unittest.main()
