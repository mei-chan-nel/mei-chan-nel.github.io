# クイックトライ データ仕様・問題追加手順

実戦演習（`/mock-exams/`）内の演習形式「クイックトライ」に関する、データ構造・更新検知・統計連携・問題追加/校閲手順をまとめる。

## 1. 構成ファイル

| パス | 役割 |
| --- | --- |
| `mock-exams/quick-try/index.json` | 公開用軽量インデックス（集計サマリ `summary`、試験一覧 `exams`、出題メタデータ一覧 `items`） |
| `mock-exams/quick-try/exams/<examId>.json` | 試験ごとの完全問題データ（校閲・更新検知用の正本：`sectionAssets`, `sharedFragments`, `curationLog`, `items`） |
| `mock-exams/quick-try/runtime/<examId>/<sectionId>.{problem,explanation}.json` | `scripts/build_quick_try_index.mjs` が自動生成する配信専用の大問別チャンク（問題/解説分離・minify済・`source`/`curationLog`除外） |
| `mock-exams/engine/prefetch.mjs` | クイックトライ・通常模試共通のキャッシュ・先読み（プリフェッチ）・サブリソース温めユーティリティ |
| `mock-exams/engine/quick-try.mjs` | 出題候補抽出・出題アルゴリズム・採点・HTML展開・設定/履歴ストア・Supabase統計連携 |
| `mock-exams/ui/quick-try-view.mjs` | クイックトライ解答・採点・解説ビュー（PC/スマホ対応・底部解答ドック） |
| `mock-exams/ui/quick-try-history.mjs` | クイックトライ学習履歴画面（`m問中n問正解`・間違えたまま一覧・復習導線） |
| `scripts/quick_try_lib.mjs` | 共有SVG/図表展開、元HTML抽出・ハッシュ計算・来歴（Provenance）生成ユーティリティ |
| `scripts/quick_try_inspect.mjs` | 元の模試/過去問を採点単位ごとに分解して校閲用に一覧表示する補助スクリプト |
| `scripts/build_quick_try_index.mjs` | `mock-exams/quick-try/exams/*.json` を集計し、`index.json`・`runtime/` チャンク・`docs/mock-exams/QUICK-TRY-POOL.md`・`mock-exams/index.html` の埋め込みサマリを更新 |
| `scripts/validate_quick_try.mjs` | 独立性・必須項目・`sharedFragments` 展開・`curationLog` 100%網羅・採点単位整合性・`runtime/` チャンク整合性を検証 |
| `scripts/check_quick_try_updates.mjs` | 元試験の `exam.json` や問題/解説HTMLの変更を検知し、再校閲が必要なクイックトライ問題を特定 |

公開・検証の原則として、`mock-exams/quick-try/` 配下には `.html` ファイルを配置しない（`validate_study_atlas.py` が全HTMLの共通ナビゲーション検証を行うため）。

---

## 2. データスキーマ

### 2.1 インデックス (`mock-exams/quick-try/index.json`)

```json
{
  "schemaVersion": 1,
  "summary": {
    "total": 326,
    "byExamType": { "all": 326, "original": 191, "past": 135 },
    "byKey": { "all:q1": 81, "original:q1": 47, "past:q1": 34 },
    "itemIdsByKey": { "original:q1": ["001-q1-07", "..."] }
  },
  "exams": [
    {
      "examId": "001",
      "examVersion": 2,
      "examKind": "original",
      "examLabel": "No.001",
      "examTitle": "...",
      "examManifest": "exams/001/2/exam.json",
      "dataFile": "quick-try/exams/001.json",
      "itemCount": 35,
      "sectionCounts": { "q1": 8, "q2a": 6, "q2b": 7, "q3": 5, "q4": 9 }
    }
  ],
  "items": [
    {
      "id": "001-q1-01",
      "examId": "001",
      "examVersion": 2,
      "examKind": "original",
      "examLabel": "No.001",
      "examTitle": "...",
      "sectionId": "q1",
      "sectionTitle": "第1問",
      "order": 1,
      "questions": [2],
      "scoringIds": ["q1-03"],
      "fieldIds": ["q1-ウ", "q1-エ"],
      "fieldLabels": ["ウ", "エ"],
      "title": "見出し",
      "maxPoints": 4,
      "dataFile": "quick-try/exams/001.json"
    }
  ]
}
```

- `summary.itemIdsByKey` はカタログ画面で出題条件（試験種別 × 大問 × 回答状況「すべて / 間違えたまま / まだ答えていない」）の該当件数 `(n)` を即時計算するために使用する。
- 問題本文や解説HTMLはインデックスに含めず、出題時に該当試験の `exams/<examId>.json` を読み込んで結合する。

### 2.2 試験別問題データ (`mock-exams/quick-try/exams/<examId>.json`)

- `schemaVersion`: `1`
- `examId`, `examVersion`, `examKind` (`"original"` | `"past"`), `examTitle`, `examLabel`, `examManifest`
- `sectionAssets`: 大問 (`q1`, `q2a`, `q2b`, `q3`, `q4`) ごとの `baseHref`, `problemHead`, `problemBodyAttrs`, `problemWrap`, `solutionHead`, `solutionBodyAttrs`, `solutionWrap`
- `sharedFragments`: 複数問で共有する大きな表・図版・SVG・会話設定などのHTML断片マップ。`problemHtml` 内では `<!-- @fragment:キー名 -->` で参照し、実行時に `expandQuickTryHtml()` で展開する。
- `curationLog`: 元試験の **すべての `exam.scoring` 単位（100%）** に対する採用・除外判定記録。
  - `{ scoringId, sectionId, question, fieldLabels, status: "adopted" | "excluded", itemId, reason }`
- `items`: 各クイックトライ問題の配列。
  - `id`: `<examId>-<sectionId>-<NN>`（例: `005-q3-01`）
  - `examId`, `examVersion`, `examKind`, `examLabel`, `examTitle`
  - `sectionId`, `sectionTitle`, `order`（大問内の出題順 `1, 2, ...`）
  - `questions`: 元の設問番号配列
  - `scoringIds`: 対応する元の採点単位ID配列（原則1単位、思考・実装が不可分な場合のみ複数単位を統合）
  - `fieldIds`, `fieldLabels`, `title`, `maxPoints`
  - `mergeReason`: 複数採点単位を統合した理由（単一単位の場合は `null`）
  - `problemHtml`: 独立した問題本文HTML（`@fragment:...` プレースホルダー可）
  - `explanationHtml`: 独立した解説HTML（図表・配点・正答表記を含む）
  - `source`: 元模試・過去問の変更検知用ハッシュ情報

---

## 3. 元問題との変更検知（`source` 来歴管理）

各問題の `source` フィールドに以下を保持する。

- `examManifest`, `examVersion`, `problemFile`, `solutionFile`
- `problemSha256`, `solutionSha256`: 元の大問HTML全体のSHA-256
- `examScoringSha256`: `exam.json` 内の該当 `section` / `fields` / `scoring` 定義の正規化JSONハッシュ
- `unitProblemSha256`, `unitSolutionSha256`: 元の問題/解説HTML内の `data-reading-units` / `data-reading-for` が該当 `scoringIds` に一致するブロックのハッシュ

更新検知コマンド:

```sh
node scripts/check_quick_try_updates.mjs
```

- `examScoringSha256`、`unitProblemSha256`、`unitSolutionSha256`、または `examVersion` が変化した場合は **再校閲が必要（alert）** として該当問題IDを報告する。
- 問題の当該ブロック以外（他問のレイアウト微調整など）のみが変わった場合は `problemSha256` の差分として区別できる。

---

## 4. 学習履歴・復習モード・外部統計連携

- **保存キー（localStorage）**:
  - 出題設定: `study-atlas:quick-try:v1:settings`（`sectionIds`, `order`, `examType`, `answerStatus`）
  - 学習履歴: `study-atlas:quick-try:v1:history`（問題IDごとに `attempts`, `correct`, `lastCorrect`, `lastAnsweredAt`, `wrong`, `wrongScoringIds`, `history[]` を保持）
  - 二重送信防止台帳: `study-atlas:quick-try:v1:delivered`（直近300件を保持）
- **集計表記と繰り返し演習**:
  - 同じ問題を何度でも解答でき、進捗および履歴一覧は `m問中n問正解` 形式で集計する。
  - スキップや途中終了した問題は履歴に記録せず、解答済みとしない。
- **間違えたままの記録と復習モード**:
  - 誤答（満点未満）となった問題・採点単位IDを記録する（`wrong: true`, `wrongScoringIds`）。
  - 出題条件で「回答状況」に `誤答復習（n）` を選ぶと復習モードで出題される（対象0件の項目はグレーアウトして選択不可）。
  - **復習モードでの解答は、`m問中n問正解` の集計およびSupabase匿名統計には加算しない。** 復習モードで正答すると「間違えたまま」から外れる。
- **Supabase匿名統計との連携**:
  - 通常モード（「すべて」「未回答のみ」）で採点した問題のみ、`mock-exams/engine/submission.mjs`（`source: "quick-try"`, `unitIds: item.scoringIds`）経由で既存のRPCへ送信し、解答した採点単位だけを既存の実戦演習統計へ合算する。出題していない採点単位を未解答・不正解として送信しない。
- **Googleログイン・データ同期**:
  - `assets/transfer/` の `quicktry` 種別（最大16区画）としてクラウド同期する。

---

## 5. 新しい模試・過去問を追加するときの手順

1. 先に通常の実戦演習として `mock-exams/exams/<examId>/<version>/` と `mock-exams/catalog.json` を登録する（[ADDING-EXAMS.md](ADDING-EXAMS.md) 参照）。
2. 元試験の構成・設問・採点単位・共有要素を確認する。
   ```sh
   node scripts/quick_try_inspect.mjs <examId>
   ```
3. 採用・除外・統合方針を決定し、`mock-exams/quick-try/exams/<examId>.json` を作成する（既存の `001.json` や `2025Honshi.json` を雛形にする）。
   - **収録方針（全単位採用）**: 単純な用語の意味・知識だけで即答できる問題（第1問 問1等）も含め、元の採点単位はすべて採用する（網羅率100%・除外0単位）。既存公開済みの試験に採点単位を追加する場合は、学習履歴・クラウド同期との互換性を保つため既存の `item.id` を振り直さず、未使用の連番IDを割り当てて `order` のみ再計算する。
   - **統合ルール**: 同じプログラム・表・思考過程を構成し、分割すると前後でヒントや条件が損なわれる採点単位のみ統合する（解答欄数や時間合わせの結合はしない）。
   - **独立性ルール**:
     - 前提文章・図表・プログラム・変数条件・確定済みの前問結果をすべて問題内に明記する。
     - 「問1で求めた…」「先ほどの…」「上記の…」等の参照表現を書き換える。
     - 「マークせよ」等のマークシート表現は「答えよ」等に改める。
     - 共有する選択肢グループ（`data-choice-fields`, `<legend>`）から他の設問の欄IDを除去し、当該問題の `data-field` だけを残す。
     - `.diagram-canvas`（2026本試 等）や `.insert-row`（Q3プログラム挿入行）の属性を維持し、他問の `data-field` を残さない。
     - 大きな共通SVG・表・図は `sharedFragments` に切り出して `<!-- @fragment:... -->` で参照する。
     - 元の `exam.scoring` すべての単位を `curationLog` に記録する（`adopted` / `excluded` と理由）。
     - `source` フィールドに元試験のバージョン・SHA-256ハッシュを記録する。
4. インデックスとプール一覧を再生成する。
   ```sh
   node scripts/build_quick_try_index.mjs
   ```
5. 検証スクリプト・自動テスト・ポータル全体チェックを実行する。
   ```sh
   node scripts/validate_quick_try.mjs
   node scripts/check_quick_try_updates.mjs
   node --test mock-exams/tests/*.test.mjs
   node scripts/check_mock_exams.mjs --skip-pdf
   python3 scripts/validate_study_atlas.py --portal-root . --app-root ../info1-quiz-app
   ```
6. 既存の模試や過去問を修正した場合は `node scripts/check_quick_try_updates.mjs` で影響を受ける問題を特定し、該当 `exams/<examId>.json` の本文・解説・`source` ハッシュを更新したうえで手順4〜5を再実行する。
