// Shared static shell for the Lab entrance and individual exhibits.
const nav = [
  ["", "トップページ"],
  ["info1-quiz-app/app/", "学習アプリ"],
  ["mock-exams/", "実戦演習"],
  ["lab/", "ラボ"],
  ["info1-quiz-app/questions/", "問題を探す"],
  ["terms/", "用語一覧"],
  ["program-trace/", "プログラムトレース"],
  ["archive/", "解説動画"],
  ["LectureNote/", "講義ノート"],
];
const footer = [
  ...nav,
  ["about.html", "このサイトについて"],
  ["study-guide.html", "使い方"],
  ["books/", "書籍案内"],
  ["privacy.html", "プライバシーポリシー"],
  ["sitemap.html", "サイトマップ"],
];
const links = (list, prefix) =>
  list
    .map(([path, name]) => `<a href="${prefix}${path}"${path === "lab/" ? ' aria-current="page"' : ""}>${name}</a>`)
    .join("\n");

export function renderPage({
  name = "Interactive Lab",
  description,
  body,
  slug = "",
  styles = [],
  scripts = [],
  help = Boolean(slug),
}) {
  const depth = slug ? slug.split("/").length : 0;
  const prefix = "../".repeat(depth + 1);
  const local = depth ? "../".repeat(depth) : "./";
  const title = slug
    ? `${name}｜ラボ｜情報Ⅰ Study Atlas`
    : "ラボ｜情報Ⅰ Study Atlas";
  const url = `https://mei-chan-nel.com/lab/${slug ? slug + "/" : ""}`;
  const crumbs = [
    {
      "@type": "ListItem",
      position: 1,
      name: "Study Atlas",
      item: "https://mei-chan-nel.com/",
    },
    {
      "@type": "ListItem",
      position: 2,
      name: "Interactive Lab",
      item: "https://mei-chan-nel.com/lab/",
    },
  ];
  if (depth > 1) crumbs.push({ "@type": "ListItem", position: 3, name: "統計・データ分析", item: "https://mei-chan-nel.com/lab/statistics/" });
  if (slug) crumbs.push({ "@type": "ListItem", position: depth > 1 ? 4 : 3, name, item: url });
  return `<!doctype html>
<html lang="ja"><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<script src="${prefix}assets/site-analytics.js?v=2026101201" defer></script>
<title>${title}</title>
<meta name="description" content="${description}" />
<meta property="og:type" content="website" /><meta property="og:locale" content="ja_JP" />
<meta property="og:title" content="${title}" /><meta property="og:description" content="${description}" />
<meta property="og:url" content="${url}" /><meta property="og:site_name" content="情報Ⅰ Study Atlas" />
<link rel="canonical" href="${url}" /><meta name="theme-color" content="#102f35" />
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml" />
<link rel="stylesheet" href="${prefix}assets/site.css?v=2026121103" />
<link rel="stylesheet" href="${local}lab.css?v=3" />${help ? `\n<link rel="stylesheet" href="${local}help/help.css?v=2026110907" />\n<script type="module" src="${local}help/launcher.mjs?v=2026110907"></script>` : ""}
<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-6257644709224446" crossorigin="anonymous"></script>
<script src="${prefix}assets/manual-ads.js?v=2026120101" defer></script>
<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: crumbs })}</script>
${styles.map((path) => `<link rel="stylesheet" href="./${path}" />`).join("\n")}
${slug === "question-map" ? `<script defer src="${prefix}info1-quiz-app/app/question-data.js?v=2026121401"></script>\n` : ""}${scripts.map((path) => `<script type="module" src="./${path}"></script>`).join("\n")}
<meta property="og:image" content="https://mei-chan-nel.com/assets/og/study-atlas-home-og.png" />
<meta property="og:image:secure_url" content="https://mei-chan-nel.com/assets/og/study-atlas-home-og.png" />
<meta property="og:image:type" content="image/png" />
<meta property="og:image:width" content="1734" />
<meta property="og:image:height" content="907" />
<meta property="og:image:alt" content="情報Ⅰ Study Atlasの学習マップ" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:image" content="https://mei-chan-nel.com/assets/og/study-atlas-home-og.png" />
<meta name="twitter:image:alt" content="情報Ⅰ Study Atlasの学習マップ" />
</head><body>
<a class="skip-link" href="#main-content">本文へ移動</a>
<header class="site-header"><div class="header-inner"><a class="brand" href="${prefix}"><span class="brand-mark" aria-hidden="true">I</span><span><strong>情報Ⅰ Study Atlas</strong><small>知識を、ひろげ、つなげる</small></span></a><nav class="global-nav" aria-label="メインナビゲーション">
${links(nav, prefix)}
</nav></div></header>
<main id="main-content" class="lab-shell ${slug ? "lab-content-page" : ""}">
<nav class="breadcrumb" aria-label="パンくずリスト"><a href="${prefix}">学習トップ</a><span aria-hidden="true">/</span>${slug ? `<a href="${local}">ラボ</a><span aria-hidden="true">/</span>${depth > 1 ? `<a href="../">統計・データ分析</a><span aria-hidden="true">/</span>` : ""}<span aria-current="page">${name}</span>` : '<span aria-current="page">ラボ</span>'}</nav>
${body}
</main>
<div class="manual-ad-slot manual-ad-slot--display" data-manual-ad="display" data-ad-placement="after-interactive-lab-main" hidden></div>
<footer class="site-footer"><div class="footer-grid"><div><p class="footer-brand">情報Ⅰ Study Atlas</p><p class="footer-copy">知識を、ひろげ、つなげる</p></div><nav aria-label="フッターナビゲーション">
${links(footer, prefix)}
</nav></div><p class="copyright"><small>&copy; 2026 めいちゃんねる</small></p></footer>
<script type="module" src="${local}navigation.mjs?v=1"></script>
</body></html>\n`;
}
