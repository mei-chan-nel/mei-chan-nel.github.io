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
      const surface = document.createElement("div");
      surface.className = "atlas-reader-sheet";
      const copy = document.createElement("div");
      copy.className = "atlas-reader-sheet-copy";
      copy.append(type, title, preview);
      surface.append(copy);
      link.append(surface);
      const resource = load(option);
      resource.preview ??= resource.html.then((html) => readOpening(html, option)).catch(() => ({}));
      void resource.preview.then(({ number, subtitle: text, excerpt: body }) => {
        if (number) title.dataset.sectionNumber = number;
        subtitle.textContent = text || "";
        excerpt.textContent = body || "";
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

export function createSheetMotion(reducedMotion) {
  let moving;
  let surface;

  function reset() {
    if (moving) {
      for (const name of ["transform", "clip-path", "opacity"]) moving.style.removeProperty(name);
      moving.removeAttribute("data-reader-moving");
      moving = null;
    }
    if (surface) {
      surface.style.removeProperty("transform");
      surface.style.removeProperty("--reader-sheet-depth");
      surface = null;
    }
  }

  function paint(edge, element, top, bottom) {
    if (reducedMotion.matches || !edge || !element || bottom <= top) { reset(); return; }
    const returning = edge.nav.dataset.readerDirection === "up";
    const approach = innerHeight - top;
    const height = bottom - top;
    const release = .20;
    const travel = Math.max(innerHeight * .44, (height + 64) / (1 - release));
    // Keep the returning preview steady when the mobile browser chrome changes height.
    const blend = returning ? clamp((top / height + .36) / 2.6)
      : clamp((approach - innerHeight * .86 + travel) / travel);
    const progress = returning ? blend : clamp((approach / innerHeight - .12) / .77);
    edge.nav.style.setProperty("--reader-progress", progress.toFixed(3));
    edge.nav.style.setProperty("--reader-blend", blend.toFixed(3));
    if ((!returning && blend >= 1) || bottom < 0 || top > innerHeight) { reset(); return; }

    const link = edge.sheets.querySelector("[data-reader-selected]");
    const preview = link?.querySelector(".atlas-reader-sheet");
    if (!preview) { reset(); return; }
    if (moving !== (returning ? null : element) || surface !== preview) reset();
    const page = layoutBox(element);
    const card = link.getBoundingClientRect();
    if (!page.width || !card.width || !card.height) { reset(); return; }

    const expansion = ease(blend);
    const left = card.left + (page.left - card.left) * expansion;
    const width = card.width + (page.width - card.width) * expansion;
    const vertical = returning ? expansion : clamp((blend - release) / (1 - release));
    const join = returning ? page.bottom : page.top;
    const topEdge = card.top + (join - card.top) * vertical;
    const previewScale = width / card.width;
    surface = preview;
    surface.style.transform = `translate(${left - card.left}px, ${topEdge - card.top}px) scale(${previewScale})`;

    // On return only the preview moves. Fade it out before it reaches the following article.
    if (returning) {
      const depth = clamp((bottom - topEdge) / (card.height * previewScale));
      surface.style.setProperty("--reader-sheet-depth", `${depth * 100}%`);
      return;
    }

    const scale = width / page.width;
    const crop = Math.max(0, page.height - innerHeight * 1.6);
    moving = element;
    moving.dataset.readerMoving = "";
    moving.style.transform = `translate(${left - page.left}px, ${topEdge - page.top}px) scale(${scale})`;
    moving.style.clipPath = `inset(0 0 ${crop}px)`;
    moving.style.opacity = ease(clamp((blend - .35) / .23)).toFixed(3);
  }

  return { paint, reset };
}
