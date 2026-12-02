const TYPES = { term: "用語解説", lecture: "講義ノート", lab: "ラボ" };
const ORDER = Object.keys(TYPES);
const clamp = (value) => Math.max(0, Math.min(1, value));
const ease = (value) => value * value * (3 - 2 * value);

function plainText(node) {
  return node?.textContent.trim().replace(/\s+/g, " ") ?? "";
}

// Copy only text from the inert document. Previewing a lab never creates a frame or form.
function readOpening(html, { kind, description }) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const root = template.content;
  const body = root.querySelector(kind === "term" ? ".term-copy" : kind === "lecture" ? ".section-body" : "main");
  const paragraph = [...body?.querySelectorAll("p") ?? []].map(plainText).find((text) => text.length >= 18);
  return {
    number: kind === "lecture" ? plainText(root.querySelector(".section-heading .section-number")) : "",
    subtitle: plainText(body?.querySelector(kind === "lab" ? "label span, h2" : "h2, h3, figcaption")),
    excerpt: (description || paragraph || root.querySelector('meta[name="description"]')?.content || "").slice(0, 260),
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
  const back = document.createElement("button");
  back.type = "button";
  back.className = "atlas-reader-return";
  back.textContent = "元のページに戻る";
  back.hidden = true;
  nav.append(sheets, back, status, retry);

  function setReturn(action) {
    back.hidden = !action;
    back.onclick = action;
  }

  function face(value) {
    nav.dataset.readerDirection = value;
    nav.setAttribute("aria-label", value === "up" ? "前に戻る" : "続けて読む");
  }

  function setStatus(state, action) {
    const message = state === "error" ? "教材を読み込めませんでした。"
      : state === "loading" ? "教材を読み込んでいます…" : "";
    if (status.textContent !== message) status.textContent = message;
    retry.hidden = state !== "error";
    retryAction = action;
    nav.hidden = !sheets.childElementCount && !message;
  }

  function select(candidate) {
    for (const link of sheets.children) {
      const selected = candidate ? link.href === candidate.url : link.hasAttribute("data-reader-default");
      link.toggleAttribute("data-reader-selected", selected);
      if (selected) link.setAttribute("aria-description", "スクロールで表示");
      else link.removeAttribute("aria-description");
    }
  }

  function render(options, primary, choose) {
    nav.dataset.readerCount = options.length;
    const sorted = [...options].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
    sheets.replaceChildren(...sorted.map((option) => {
      const link = document.createElement("a");
      link.href = option.url;
      link.dataset.readerKind = option.kind;
      link.dataset.readerCandidate = "";
      link.toggleAttribute("data-reader-default", option === primary);
      link.setAttribute("aria-label", `${TYPES[option.kind]}、${option.label}`);
      const type = document.createElement("span");
      type.className = "atlas-reader-choice-type";
      type.textContent = TYPES[option.kind];
      const title = document.createElement("strong");
      title.className = "atlas-reader-sheet-title";
      title.textContent = option.label;
      const preview = document.createElement("div");
      preview.className = "atlas-reader-preview";
      preview.setAttribute("aria-hidden", "true");
      const subtitle = document.createElement("b");
      const excerpt = document.createElement("p");
      preview.append(subtitle, excerpt);
      link.append(type, title, preview);
      const resource = load(option);
      resource.preview ??= resource.html.then((html) => readOpening(html, option)).catch(() => ({}));
      void resource.preview.then(({ number, subtitle: text, excerpt: copy }) => {
        if (number) title.dataset.sectionNumber = number;
        subtitle.textContent = text || "";
        excerpt.textContent = copy || "";
      });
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
  return { nav, sheets, face, render, select, setStatus, setReturn };
}

// Layout and URL selection track the full-size document even while its pixels are moving.
export function layoutBox(element) {
  const rect = element.getBoundingClientRect();
  if (!element.hasAttribute("data-reader-moving")) return rect;
  const transform = getComputedStyle(element).transform;
  if (transform === "none") return rect;
  const matrix = new DOMMatrixReadOnly(transform);
  return new DOMRect(rect.x - matrix.e, rect.y - matrix.f, rect.width / matrix.a, rect.height / matrix.d);
}

function sheetFrame(page, sheet, fraction, vertical, upward) {
  const scale = 1 + (sheet.width / page.width - 1) * fraction;
  const x = (sheet.left - page.left) * fraction;
  const y = upward ? (sheet.bottom - page.bottom) * vertical + page.height * (1 - scale)
    : (sheet.top - page.top) * vertical;
  const height = Math.max(sheet.height / scale, innerHeight * 1.6);
  const crop = Math.max(0, page.height - height);
  return {
    transform: `translate(${x}px, ${y}px) scale(${scale})`,
    clipPath: upward ? `inset(${crop}px 0 0)` : `inset(0 0 ${crop}px)`,
  };
}

export function createSheetMotion(reducedMotion) {
  let moving;

  function reset() {
    if (!moving) return;
    for (const name of ["transform", "clip-path", "opacity"]) moving.style.removeProperty(name);
    moving.removeAttribute("data-reader-moving");
    moving = null;
  }

  function paint(edge, element, top, bottom) {
    if (reducedMotion.matches || !edge || !element) { reset(); return; }
    const up = edge.nav.dataset.readerDirection === "up";
    const approach = up ? bottom : innerHeight - top;
    const progress = clamp((approach / innerHeight - .12) / .77);
    const blendEnd = innerHeight * .86;
    // Give the page more scroll distance than the gap between its preview and its final top.
    const travel = Math.max(innerHeight * .44, bottom - top + 78);
    const blend = clamp((approach - blendEnd + travel) / travel);
    edge.nav.style.setProperty("--reader-progress", progress.toFixed(3));
    edge.nav.style.setProperty("--reader-blend", blend.toFixed(3));
    if (blend >= 1 || bottom < 0 || top > innerHeight) { reset(); return; }
    const link = edge.sheets.querySelector("[data-reader-selected]");
    if (!link) { reset(); return; }
    if (moving !== element) reset();
    const page = layoutBox(element);
    if (!page.width) return;
    const sheet = link.getBoundingClientRect();
    const frame = sheetFrame(page, sheet, 1 - ease(blend), 1 - blend, up);
    moving = element;
    element.dataset.readerMoving = "";
    element.style.transform = frame.transform;
    element.style.clipPath = frame.clipPath;
    element.style.opacity = ease(clamp(blend / .6)).toFixed(3);
  }

  return { paint, reset };
}
