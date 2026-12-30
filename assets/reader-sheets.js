const TYPES = { term: "用語解説", video: "解説動画", lecture: "講義ノート", lab: "ラボ", app: "学習アプリ", mock: "実戦演習" };
const ORDER = Object.keys(TYPES);
const clamp = (value) => Math.max(0, Math.min(1, value));
const ease = (value) => value * value * (3 - 2 * value);
const land = (value) => value * (1 + value - value * value);

function plainText(node) {
  return node?.textContent.trim().replace(/\s+/g, " ") ?? "";
}

// Copy only text from the inert document. Previewing a lab never creates a frame or form.
function readOpening(root, { kind, isAppSummary, subtitle, description, excerpt: customExcerpt, fieldLabel, count, question, label }) {
  if (isAppSummary) {
    return { number: "", subtitle: subtitle || "", excerpt: customExcerpt || "今回の結果と解説へ戻ります" };
  }
  if (kind === "mock") {
    return { number: "", subtitle: subtitle || "", excerpt: customExcerpt || "オリジナル模試の第3問を1回分、小問ごとに順番に解きます" };
  }
  if (kind === "app") return { excerpt: `${label}の問題をランダムに${count}問出題します` };
  if (kind === "video") {
    const firstQuestion = plainText(root.querySelector(question ? "#q-" + question + " h2" : ".video-question-card h2"));
    const meta = [fieldLabel, count ? `全${count}問` : ""].filter(Boolean).join("・");
    const excerpt = [question ? "" : description, firstQuestion].filter(Boolean).join(" ")
      || root.querySelector('meta[name="description"]')?.content
      || "";
    return {
      number: "",
      subtitle: meta || plainText(root.querySelector(".video-question-meta")),
      excerpt: excerpt.slice(0, 260),
    };
  }
  const body = root.querySelector(kind === "term" ? ".term-copy" : kind === "lecture" ? ".section-body" : "main");
  let excerpt = description;
  if (!excerpt && body) {
    for (const paragraph of body.querySelectorAll("p")) {
      const text = plainText(paragraph);
      if (text.length >= 18) { excerpt = text; break; }
    }
  }
  return {
    number: kind === "lecture" ? plainText(root.querySelector(".section-heading .section-number")) : "",
    subtitle: plainText(body?.querySelector(kind === "lab" ? "label span, h2" : "h2, h3, figcaption")),
    excerpt: (excerpt || root.querySelector('meta[name="description"]')?.content || "").slice(0, 260),
  };
}

export function createSheetEdge(direction, load) {
  const nav = document.createElement("nav");
  nav.className = "atlas-reader-edge";
  const sheets = document.createElement("div");
  sheets.className = "atlas-reader-choices";
  const status = document.createElement("p");
  status.className = "atlas-reader-status";
  status.setAttribute("role", "status");
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "再試行";
  let retryAction;
  retry.addEventListener("click", () => retryAction?.());
  nav.append(sheets, status, retry);

  function face(value) {
    nav.dataset.readerDirection = value;
    nav.setAttribute("aria-label", value === "up" ? "前に戻る" : "続けて読む");
  }

  function setStatus(state, action) {
    const message = state === "error" ? "教材を読み込めませんでした。"
      : state === "loading" ? "教材を読み込んでいます…" : "";
    if (status.textContent !== message) status.textContent = message;
    nav.toggleAttribute("data-reader-loading", state === "loading");
    retry.hidden = state !== "error";
    retryAction = action;
    nav.hidden = !sheets.childElementCount && !message;
  }

  function select(candidate) {
    for (const link of sheets.children) {
      const targetUrl = link.dataset.readerUrl || link.href;
      const selected = candidate ? targetUrl === candidate.url : link.hasAttribute("data-reader-default");
      link.toggleAttribute("data-reader-selected", selected);
      link.setAttribute("aria-description", selected
        ? (link.dataset.readerKind === "mock"
          ? "選択中・クリックで開始"
          : "選択中・もう一度クリックまたはスクロールで表示")
        : "クリックで選択");
    }
  }

  function render(options, primary, choose, { resolveHref, onWarm } = {}) {
    nav.dataset.readerCount = options.length;
    const rest = options
      .filter((option) => option !== primary)
      .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
    const hasPrimary = Boolean(primary && options.includes(primary));
    const ordered = hasPrimary ? [primary, ...rest] : rest;
    sheets.replaceChildren(...ordered.map((option) => {
      const link = document.createElement("a");
      link.href = resolveHref ? resolveHref(option) : option.url;
      link.dataset.readerUrl = option.url;
      link.dataset.readerKind = option.kind;
      link.dataset.readerCandidate = "";
      link.toggleAttribute("data-reader-default", option === primary);
      const detail = option.isAppSummary || option.kind === "mock" ? "" : option.kind === "app" ? option.count + "問" : option.question ? "Q" + option.question : "";
      const caption = [TYPES[option.kind], detail].filter(Boolean).join(" · ");
      const heading = option.isAppSummary || option.kind === "mock" ? option.label : option.kind === "app" ? `${option.label}の確認テスト` : option.label;
      link.setAttribute("aria-label", caption + "、" + heading);

      const type = document.createElement("span");
      type.className = "atlas-reader-choice-type";
      const icon = document.createElement("span");
      icon.className = "atlas-reader-kind-icon";
      icon.setAttribute("aria-hidden", "true");
      const kindName = document.createElement("span");
      kindName.className = "atlas-reader-kind-name";
      kindName.textContent = TYPES[option.kind];
      type.append(icon, kindName);
      if (detail) {
        const detailBadge = document.createElement("span");
        detailBadge.className = "atlas-reader-choice-detail";
        detailBadge.textContent = detail;
        type.append(detailBadge);
      }

      const title = document.createElement("strong");
      title.className = "atlas-reader-sheet-title";
      title.textContent = heading;
      const preview = document.createElement("div");
      preview.className = "atlas-reader-preview";
      preview.setAttribute("aria-hidden", "true");
      const subtitle = document.createElement("b");
      const excerpt = document.createElement("p");
      preview.append(subtitle, excerpt);
      const surface = document.createElement("div");
      surface.className = "atlas-reader-sheet";
      const copy = document.createElement("div");
      copy.className = "atlas-reader-sheet-copy";
      copy.append(type, title, preview);
      surface.append(copy);
      link.append(surface);

      const resource = load(option);
      resource.preview ??= resource.source.then((root) => readOpening(root, option)).catch(() => ({}));
      void resource.preview.then(({ number, subtitle: text, excerpt: body }) => {
        if (number) title.dataset.sectionNumber = number;
        subtitle.textContent = text || "";
        excerpt.textContent = body || "";
      });
      if (option.kind === "mock" && onWarm) {
        const triggerWarm = () => onWarm(option);
        link.addEventListener("pointerenter", triggerWarm, { once: true, passive: true });
        link.addEventListener("focusin", triggerWarm, { once: true, passive: true });
        link.addEventListener("touchstart", triggerWarm, { once: true, passive: true });
      }
      link.addEventListener("click", (event) => {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        choose(option);
      });
      return link;
    }));
    select(primary);
    setStatus(null);
  }

  face(direction);
  setStatus(null);
  return { nav, sheets, face, render, select, setStatus };
}

// Layout and URL selection track the full-size document even while its pixels are moving.
const poses = new WeakMap();

export function layoutBox(element) {
  const rect = element.getBoundingClientRect();
  const pose = poses.get(element);
  if (!pose) return rect;
  return new DOMRect(rect.x - pose.x, rect.y - pose.y, rect.width / pose.scale, rect.height / pose.scale);
}

export function createSheetMotion(reducedMotion) {
  const SELECT_SCALE = 1.035;
  let activeEdge;
  let moving;
  let surface;

  function reset() {
    if (moving) {
      for (const name of ["transform", "clip-path", "opacity"]) moving.style.removeProperty(name);
      moving.removeAttribute("data-reader-moving");
      poses.delete(moving);
      moving = null;
    }
    if (surface) {
      surface.style.removeProperty("transform");
      surface = null;
    }
    if (activeEdge) {
      activeEdge.removeAttribute("data-reader-animating");
      activeEdge = null;
    }
  }

  function paint(edge, element, top, bottom) {
    if (reducedMotion.matches || !edge || bottom <= top) { reset(); return; }
    const approach = innerHeight - top;
    const release = .08;
    const count = Number(edge.nav.dataset.readerCount || 0);
    const multiRow = count >= 3;
    const height = bottom - top;
    const travel = multiRow
      ? Math.max(180, Math.min(innerHeight * .50, innerHeight - height - 100))
      : Math.max(innerHeight * .52, (height + 64) / (1 - release));
    const blend = element ? clamp((approach - innerHeight * .96 + travel) / travel) : 0;
    const progress = clamp((approach / innerHeight - .12) / .77);
    const lift = multiRow ? -2 - progress * 8 : -3 - progress * 22;
    const link = edge.sheets.querySelector("[data-reader-selected]");
    const preview = link?.querySelector(".atlas-reader-sheet");
    if (moving !== element || surface !== preview) reset();

    // Sample the grid and the page before changing either transform for this frame.
    const animate = element && preview && blend < 1 && bottom > 0 && top < innerHeight;
    const page = animate && layoutBox(element);
    const card = animate && link.getBoundingClientRect();
    const cardTop = animate && edge.sheets.getBoundingClientRect().top + link.offsetTop + lift;
    edge.nav.style.setProperty("--reader-lift", `${lift}px`);
    edge.nav.style.setProperty("--reader-blend", blend.toFixed(4));
    edge.nav.toggleAttribute("data-reader-settled", blend >= 1);
    if (!animate || !page.width || !card.width) { reset(); return; }

    activeEdge = edge.nav;
    activeEdge.setAttribute("data-reader-animating", "");
    const startWidth = Math.min(page.width, card.width * SELECT_SCALE);
    const startScale = startWidth / card.width;
    const startLeft = card.left - (startWidth - card.width) / 2;
    const startTop = cardTop - (card.height * (startScale - 1)) / 2;
    const expansion = ease(blend);
    const left = startLeft + (page.left - startLeft) * expansion;
    const width = startWidth + (page.width - startWidth) * expansion;
    const vertical = land(clamp((blend - release) / (1 - release)));
    const topEdge = startTop + (page.top - startTop) * vertical;
    const previewScale = width / card.width;
    surface = preview;
    surface.style.transform = `translate(${left - card.left}px, ${topEdge - cardTop}px) scale(${previewScale})`;

    const scale = width / page.width;
    const isNewMoving = moving !== element;
    moving = element;
    if (isNewMoving) {
      const crop = Math.max(0, page.height - innerHeight * 1.6);
      moving.dataset.readerMoving = "";
      moving.style.clipPath = `inset(0 0 ${crop}px)`;
    }
    const pose = { x: left - page.left, y: topEdge - page.top, scale };
    poses.set(moving, pose);
    moving.style.transform = `translate(${pose.x}px, ${pose.y}px) scale(${scale})`;
    moving.style.opacity = ease(clamp((blend - .35) / .23)).toFixed(3);
  }

  return { paint, reset };
}
