import { defaultInput } from "../program-trace/studio/documents.js";

function inputSpec(overrides = {}) {
  return { ...defaultInput(), ...overrides };
}

export const LECTURE_PROGRAMS = [
  {
    id: "alg-area",
    sectionId: "programming-algorithm",
    title: "長方形の面積を求める",
    source: [
      "width = 【外部からの入力】",
      "height = 【外部からの入力】",
      "area = width * height",
      "表示する(area)",
    ].join("\n"),
    settings: {
      indexBase: 0,
      inputs: {
        width: inputSpec({ kind: "number", integer: true, min: 1, max: 100 }),
        height: inputSpec({ kind: "number", integer: true, min: 1, max: 100 }),
      },
    },
    cases: [
      { inputs: [5, 3], outputs: ["15"], variables: { width: 5, height: 3, area: 15 } },
    ],
  },
  {
    id: "val-assign",
    sectionId: "programming-values",
    title: "変数への代入と上書き",
    source: [
      "x = 2",
      "y = x + 3",
      "x = y * 2",
      '表示する("xは", x, "、yは", y)',
    ].join("\n"),
    settings: { indexBase: 0, inputs: {} },
    cases: [
      { inputs: [], outputs: ["xは10、yは5"], variables: { x: 10, y: 5 } },
    ],
  },
  {
    id: "branch-score",
    sectionId: "programming-branch",
    title: "点数による成績判定",
    source: [
      "score = 【外部からの入力】",
      "もし score >= 80 ならば：",
      '  grade = "A"',
      "そうでなくもし score >= 60 ならば：",
      '  grade = "B"',
      "そうでなければ：",
      '  grade = "C"',
      "表示する(grade)",
    ].join("\n"),
    settings: {
      indexBase: 0,
      inputs: {
        score: inputSpec({ kind: "number", integer: true, min: 0, max: 100 }),
      },
    },
    cases: [
      { inputs: [85], outputs: ["A"], variables: { score: 85, grade: "A" } },
      { inputs: [70], outputs: ["B"], variables: { score: 70, grade: "B" } },
      { inputs: [60], outputs: ["B"], variables: { score: 60, grade: "B" } },
      { inputs: [59], outputs: ["C"], variables: { score: 59, grade: "C" } },
      { inputs: [40], outputs: ["C"], variables: { score: 40, grade: "C" } },
    ],
  },
  {
    id: "branch-fee",
    sectionId: "programming-branch",
    title: "年齢による料金区分",
    source: [
      "age = 【外部からの入力】",
      "もし age < 18 ならば：",
      '  fee = "子ども"',
      "そうでなくもし age < 65 ならば：",
      '  fee = "一般"',
      "そうでなければ：",
      '  fee = "シニア"',
      "表示する(fee)",
    ].join("\n"),
    settings: {
      indexBase: 0,
      inputs: {
        age: inputSpec({ kind: "number", integer: true, min: 0, max: 120 }),
      },
    },
    cases: [
      { inputs: [17], outputs: ["子ども"], variables: { age: 17, fee: "子ども" } },
      { inputs: [18], outputs: ["一般"], variables: { age: 18, fee: "一般" } },
      { inputs: [64], outputs: ["一般"], variables: { age: 64, fee: "一般" } },
      { inputs: [65], outputs: ["シニア"], variables: { age: 65, fee: "シニア" } },
    ],
  },
  {
    id: "branch-logic",
    sectionId: "programming-branch",
    title: "論理演算（and・or）を使う分岐",
    source: [
      "x = 8",
      "y = 3",
      "もし x > 0 and y > 0 ならば：",
      '  表示する("xもyも正")',
      "そうでなくもし x < 0 or y < 0 ならば：",
      '  表示する("xまたはyが負")',
      "そうでなければ：",
      '  表示する("どちらも0以上で、xまたはyが0")',
    ].join("\n"),
    settings: { indexBase: 0, inputs: {} },
    cases: [
      { inputs: [], outputs: ["xもyも正"], variables: { x: 8, y: 3 } },
    ],
  },
  {
    id: "for-sum",
    sectionId: "programming-for",
    title: "1から5までの合計",
    source: [
      "goukei = 0",
      "n を 1 から 5 まで 1 ずつ増やしながら繰り返す：",
      "  goukei = goukei + n",
      "表示する(goukei)",
    ].join("\n"),
    settings: { indexBase: 0, inputs: {} },
    cases: [
      { inputs: [], outputs: ["15"], variables: { goukei: 15 } },
    ],
  },
  {
    id: "for-nested",
    sectionId: "programming-for",
    title: "二重の反復（九九の一部を表示）",
    source: [
      "i を 1 から 3 まで 1 ずつ増やしながら繰り返す：",
      "  j を 1 から 4 まで 1 ずつ増やしながら繰り返す：",
      '    表示する(i, "×", j, "=", i * j)',
    ].join("\n"),
    settings: { indexBase: 0, inputs: {} },
    cases: [
      {
        inputs: [],
        outputs: [
          "1×1=1", "1×2=2", "1×3=3", "1×4=4",
          "2×1=2", "2×2=4", "2×3=6", "2×4=8",
          "3×1=3", "3×2=6", "3×3=9", "3×4=12",
        ],
      },
    ],
  },
  {
    id: "while-double",
    sectionId: "programming-while",
    title: "100未満の間2倍し続ける",
    source: [
      "n = 1",
      "n < 100 の間繰り返す：",
      "  n = n * 2",
      "表示する(n)",
    ].join("\n"),
    settings: { indexBase: 0, inputs: {} },
    cases: [
      { inputs: [], outputs: ["128"], variables: { n: 128 } },
    ],
  },
  {
    id: "while-sentinel",
    sectionId: "programming-while",
    title: "0が入力されるまで合計する",
    source: [
      "goukei = 0",
      "number = 【外部からの入力】",
      "number != 0 の間繰り返す：",
      "  goukei = goukei + number",
      "  number = 【外部からの入力】",
      "表示する(goukei)",
    ].join("\n"),
    settings: {
      indexBase: 0,
      inputs: {
        number: inputSpec({ kind: "number", integer: true, min: -1000, max: 1000 }),
      },
    },
    cases: [
      { inputs: [5, 3, 0], outputs: ["8"], variables: { goukei: 8, number: 0 } },
      { inputs: [0], outputs: ["0"], variables: { goukei: 0, number: 0 } },
    ],
  },
  {
    id: "array-scores",
    sectionId: "programming-data-structures",
    title: "一次元配列の参照と更新",
    source: [
      "Scores = [72, 85, 91, 68]",
      "表示する(Scores[0])",
      "Scores[3] = 70",
      "表示する(Scores)",
    ].join("\n"),
    settings: { indexBase: 0, inputs: {} },
    cases: [
      { inputs: [], outputs: ["72", "[72, 85, 91, 70]"], variables: { Scores: [72, 85, 91, 70] } },
    ],
  },
  {
    id: "array-kaiin",
    sectionId: "programming-data-structures",
    title: "二次元配列から行と列を指定して表示する",
    source: [
      'Kaiin = [["田中", 25, "男性"], ["山田", 30, "女性"], ["鈴木", 23, "女性"], ["佐藤", 44, "男性"]]',
      "i を 0 から 要素数(Kaiin) - 1 まで 1 ずつ増やしながら繰り返す：",
      '  表示する(Kaiin[i, 0], "さんは", Kaiin[i, 1], "歳の", Kaiin[i, 2], "です。")',
    ].join("\n"),
    settings: { indexBase: 0, inputs: {} },
    cases: [
      {
        inputs: [],
        outputs: [
          "田中さんは25歳の男性です。",
          "山田さんは30歳の女性です。",
          "鈴木さんは23歳の女性です。",
          "佐藤さんは44歳の男性です。",
        ],
      },
    ],
  },
  {
    id: "func-menseki",
    sectionId: "programming-functions",
    title: "関数の定義と呼出し（長方形の面積）",
    source: [
      "定義する menseki(tate, yoko)：",
      "  s = tate * yoko",
      "  返す s",
      "kekka = menseki(4, 3)",
      "表示する(kekka)",
    ].join("\n"),
    settings: { indexBase: 0, inputs: {} },
    cases: [
      { inputs: [], outputs: ["12"], variables: { kekka: 12 } },
    ],
  },
  {
    id: "sort-bubble",
    sectionId: "programming-sort-search",
    title: "バブルソート（昇順に並び替える）",
    source: [
      "A = [3, 8, 2, 6, 5]",
      "i を 0 から 要素数(A) - 2 まで 1 ずつ増やしながら繰り返す：",
      "  j を 0 から 要素数(A) - 2 - i まで 1 ずつ増やしながら繰り返す：",
      "    もし A[j] > A[j + 1] ならば：",
      "      temp = A[j]",
      "      A[j] = A[j + 1]",
      "      A[j + 1] = temp",
      "表示する(A)",
    ].join("\n"),
    settings: { indexBase: 0, inputs: {} },
    cases: [
      { inputs: [], outputs: ["[2, 3, 5, 6, 8]"], variables: { A: [2, 3, 5, 6, 8] } },
    ],
  },
  {
    id: "search-linear",
    sectionId: "programming-sort-search",
    title: "線形探索（先頭から順に探す）",
    source: [
      "Data = [25, 18, 31, 42]",
      "atai = 【外部からの入力】",
      "owari = 0",
      "i を 0 から 要素数(Data) - 1 まで 1 ずつ増やしながら繰り返す：",
      "  もし Data[i] == atai ならば：",
      '    表示する(atai, "は", i, "番目にありました")',
      "    owari = 1",
      "もし owari == 0 ならば：",
      '  表示する(atai, "は見つかりませんでした")',
    ].join("\n"),
    settings: {
      indexBase: 0,
      inputs: {
        atai: inputSpec({ kind: "number", integer: true, min: 0, max: 100 }),
      },
    },
    cases: [
      { inputs: [31], outputs: ["31は2番目にありました"], variables: { owari: 1 } },
      { inputs: [30], outputs: ["30は見つかりませんでした"], variables: { owari: 0 } },
    ],
  },
  {
    id: "search-binary",
    sectionId: "programming-sort-search",
    title: "二分探索（整列済みデータから探す）",
    source: [
      "Data = [3, 18, 29, 33, 48, 52, 62, 77, 89, 97]",
      "kazu = 要素数(Data)",
      "atai = 【外部からの入力】",
      "hidari = 0",
      "migi = kazu - 1",
      "owari = 0",
      "hidari <= migi and owari == 0 の間繰り返す：",
      "  aida = (hidari + migi) ÷ 2",
      "  もし Data[aida] == atai ならば：",
      '    表示する(atai, "は", aida, "番目にありました")',
      "    owari = 1",
      "  そうでなくもし Data[aida] < atai ならば：",
      "    hidari = aida + 1",
      "  そうでなければ：",
      "    migi = aida - 1",
      "もし owari == 0 ならば：",
      '  表示する(atai, "は見つかりませんでした")',
    ].join("\n"),
    settings: {
      indexBase: 0,
      inputs: {
        atai: inputSpec({ kind: "number", integer: true, min: 0, max: 100 }),
      },
    },
    cases: [
      { inputs: [62], outputs: ["62は6番目にありました"], variables: { owari: 1 } },
      { inputs: [50], outputs: ["50は見つかりませんでした"], variables: { owari: 0 } },
      { inputs: [3], outputs: ["3は0番目にありました"], variables: { owari: 1 } },
      { inputs: [97], outputs: ["97は9番目にありました"], variables: { owari: 1 } },
    ],
  },
  {
    id: "test-even",
    sectionId: "programming-test",
    title: "練習1：偶数判定",
    source: [
      "n = 【外部からの入力】",
      "もし n % 2 == 0 ならば：",
      '  表示する("偶数")',
      "そうでなければ：",
      '  表示する("奇数")',
    ].join("\n"),
    settings: {
      indexBase: 0,
      inputs: {
        n: inputSpec({ kind: "number", integer: true, min: -1000, max: 1000 }),
      },
    },
    cases: [
      { inputs: [4], outputs: ["偶数"] },
      { inputs: [7], outputs: ["奇数"] },
      { inputs: [0], outputs: ["偶数"] },
    ],
  },
  {
    id: "test-leap",
    sectionId: "programming-test",
    title: "練習2：うるう年判定",
    source: [
      "year = 【外部からの入力】",
      "もし year % 400 == 0 ならば：",
      '  表示する("うるう年")',
      "そうでなくもし year % 100 == 0 ならば：",
      '  表示する("平年")',
      "そうでなくもし year % 4 == 0 ならば：",
      '  表示する("うるう年")',
      "そうでなければ：",
      '  表示する("平年")',
    ].join("\n"),
    settings: {
      indexBase: 0,
      inputs: {
        year: inputSpec({ kind: "number", integer: true, min: 1, max: 9999 }),
      },
    },
    cases: [
      { inputs: [2000], outputs: ["うるう年"] },
      { inputs: [1900], outputs: ["平年"] },
      { inputs: [2024], outputs: ["うるう年"] },
      { inputs: [2025], outputs: ["平年"] },
    ],
  },
  {
    id: "test-prime",
    sectionId: "programming-test",
    title: "練習3：素数判定",
    source: [
      "n = 【外部からの入力】",
      "is_prime = 1",
      "i を 2 から n - 1 まで 1 ずつ増やしながら繰り返す：",
      "  もし n % i == 0 ならば：",
      "    is_prime = 0",
      "もし is_prime == 1 ならば：",
      '  表示する("素数")',
      "そうでなければ：",
      '  表示する("素数ではない")',
    ].join("\n"),
    settings: {
      indexBase: 0,
      inputs: {
        n: inputSpec({ kind: "number", integer: true, min: 2, max: 1000 }),
      },
    },
    cases: [
      { inputs: [2], outputs: ["素数"], variables: { is_prime: 1 } },
      { inputs: [7], outputs: ["素数"], variables: { is_prime: 1 } },
      { inputs: [9], outputs: ["素数ではない"], variables: { is_prime: 0 } },
    ],
  },
  {
    id: "test-dice",
    sectionId: "programming-test",
    title: "サイコロの出目のシミュレーション",
    source: [
      "Counts = [0, 0, 0, 0, 0, 0]",
      "kaisu = 20",
      "i を 1 から kaisu まで 1 ずつ増やしながら繰り返す：",
      "  deme = 整数(乱数() * 6) + 1",
      "  Counts[deme - 1] = Counts[deme - 1] + 1",
      "表示する(Counts)",
    ].join("\n"),
    settings: { indexBase: 0, inputs: {} },
    cases: [
      { inputs: [], verify: "dice" },
    ],
  },
];

export const LECTURE_PROGRAMS_BY_ID = new Map(
  LECTURE_PROGRAMS.map((entry) => [entry.id, entry]),
);
