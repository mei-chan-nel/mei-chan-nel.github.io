# SEO・公開URL構成

更新日: 2026-12-17

## 正規入口

|目的|正規URL|
|---|---|
|サイトトップ|`https://mei-chan-nel.com/`|
|タグから問題を探す|`https://mei-chan-nel.com/info1-quiz-app/questions/`|
|学習アプリ|`https://mei-chan-nel.com/info1-quiz-app/app/`|
|実戦演習|`https://mei-chan-nel.com/mock-exams/`|
|用語一覧|`https://mei-chan-nel.com/terms/`|
|解説動画一覧|`https://mei-chan-nel.com/archive/`|
|講義ノート|`https://mei-chan-nel.com/LectureNote/`|
|プログラムトレース一覧|`https://mei-chan-nel.com/program-trace/`|

検索条件は正規ページのフラグメントで表します。旧 `questions/tags.html` は `noindex` の互換スタブであり、サイトマップ・内部リンク・canonicalには使用しません。動画のキーワード検索ページは廃止しています。

## クロール・インデックス制御

- `robots.txt` で内部開発・検証用パス（`/docs/`, `/scripts/`, `/tools/`, `/projects/`, `/lab/tools/`, `/mock-exams/exams/*/source/`, `/mock-exams/connection-check.html`, `/info1-quiz-app/docs/`, `/info1-quiz-app/scripts/`）のクロールを除外し、公開教材と `noindex` 確認対象ページはクロールを許可します。
- プログラムトレースは一覧だけを検索対象にします。個々の実行画面は `/program-trace/run.html#<id>` に集約し、共有画面 `/program-trace/studio/share.html` とともに静的HTMLへ `noindex, follow` を指定しています。サイトマップには登録しません。
- 実戦演習の過去問個別HTML（`mock-exams/exams/{2025Honshi,2025Tuishi,2026Honshi,2026Tuishi}/1/*.html` および `screen/*.html`）は画面表示用の構成パーツであり単体での検索結果掲載を避けるため `noindex, follow` を付与し、入口の `/mock-exams/` を正規ページとして案内します。
- 確認モーダルや非表示の学習状態UI（学習アプリの `<dialog>`、実戦演習の `<dialog>`、用語ページの `.term-page-state`）には `data-nosnippet` を付与し、検索スニペットへの不要なUI文言混入を抑止しています。
- `sitemap.xml` の全 `<url>` エントリに `<lastmod>YYYY-MM-DD</lastmod>` を出力し、各ページの最終更新日（未コミット変更時はファイル更新日、コミット済みファイルは最終コミット日）を正確に伝えます。

## ページ階層

- 動画一覧 → 5分野 → 21ジャンル → 問題カード。
- プログラミングには通常6ジャンルに加えて、指定順27問の最短学習コースを用意。
- 問題検索はタグ一覧と結果カードを一つのページに集約。
- 各公開HTMLは title、description、canonical、og:url、JSON-LD、BreadcrumbList を持つ。静的な教材ページは h1 を1つ、学習アプリは表示中の画面ごとに h1 を1つ持つ。

## 更新手順

```bash
python3 scripts/generate_video_pages.py
python3 scripts/build_program_trace_pages.py
python3 scripts/generate_term_guides.py --app-root ../info1-quiz-app
python3 ../info1-quiz-app/scripts/generate_question_pages.py
python3 scripts/update_sitemap.py --app-root ../info1-quiz-app
python3 scripts/validate_portal.py --app-root ../info1-quiz-app
```

レポートは動画の330問・5分野・21ジャンル、問題検索の1,635問・239タグ、サイトマップの公開URLを機械的に突合します。
