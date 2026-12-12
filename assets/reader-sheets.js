const TYPES = { term: "用語解説", video: "解説動画", lecture: "講義ノート", lab: "ラボ", app: "学習アプリ" };
const ORDER = Object.keys(TYPES);
const clamp = (value) => Math.max(0, Math.min(1, value));
const ease = (value) => value * value * (3 - 2 * value);
const land = (value) => value * (1 + value - value * value);

function plainText(node) {
  return node?.textContent.trim().replace(/\s+/g, " ") ?? "";
}

// Copy only text from the inert document. Previewing a lab never creates a frame or form.
function readOpening(root, { kind, description, fieldLabel, count, question }) {
  if (kind === "app") return { excerpt: "解答は学習記録に残ります。" };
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
  const header = document.createElement("div");
  header.className = "atlas-reader-header";
  header.hidden = true;
  const heading = document.createElement("p");
  heading.className = "atlas-reader-heading";
  const directionBadge = document.createElement("span");
  directionBadge.className = "atlas-reader-direction-badge";
  directionBadge.setAttribute("aria-hidden", "true");
  const headingText = document.createElement("span");
  headingText.className = "atlas-reader-heading-text";
  heading.append(directionBadge, headingText);
  const guide = document.createElement("p");
  guide.className = "atlas-reader-guide";
  header.append(heading, guide);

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
  nav.append(header, sheets, status, retry);

  let currentContext = {};
  let currentOptions = [];
  const optionByLink = new WeakMap();

  function face(value) {
    nav.dataset.readerDirection = value;
    nav.setAttribute("aria-label", value === "up" ? "前に戻る" : "続けて読む");
    directionBadge.textContent = value === "up" ? "↑" : "↓";
  }

  function setStatus(state, action) {
    const message = state === "error" ? "教材を読み込めませんでした。"
      : state === "loading" ? "教材を読み込んでいます…" : "";
    if (status.textContent !== message) status.textContent = message;
    nav.toggleAttribute("data-reader-loading", state === "loading");
    retry.hidden = state !== "error";
    retryAction = action;
    nav.hidden = !sheets.querySelector("a[data-reader-candidate]") && !message;
  }

  function select(candidate) {
    const links = [...sheets.querySelectorAll("a[data-reader-candidate]")];
    let selectedLink = null;
    for (const link of links) {
      const selected = candidate ? link.href === candidate.url : link.hasAttribute("data-reader-default");
      link.toggleAttribute("data-reader-selected", selected);
      if (selected) selectedLink = link;
      link.setAttribute("aria-description", selected
        ? "選択中・もう一度押すかスクロールで表示"
        : "押して選択");
      const isDefault = link.hasAttribute("data-reader-default");
      const wideAction = link.querySelector(".atlas-reader-action-wide");
      const compactAction = link.querySelector(".atlas-reader-action-compact");
      if (wideAction) {
        wideAction.textContent = selected
          ? (isDefault ? "押すかスクロールで開く ↓" : "✓ 選択中 · もう一度で開く ↓")
          : "";
      }
      if (compactAction) {
        compactAction.textContent = selected
          ? (isDefault ? "押すかスクロール ↓" : "✓ 選択中 · 押して開く")
          : "";
      }
    }

    const selectedOption = selectedLink ? optionByLink.get(selectedLink) : null;
    const switched = Boolean(selectedLink && !selectedLink.hasAttribute("data-reader-default"));
    nav.toggleAttribute("data-reader-switched", switched);
    if (switched && selectedOption) {
      headingText.textContent = `選択中：${TYPES[selectedOption.kind]}「${selectedOption.label}」`;
      guide.textContent = "もう一度押すか、このままスクロールで開く";
      guide.hidden = false;
    } else {
      headingText.textContent = currentContext.returnToOrigin
        ? "このままスクロールで元の教材へ戻る"
        : "このままスクロールで次へ";
      if (currentOptions.length > 1) {
        guide.textContent = "下の教材を押して切替・もう一度かスクロールで開く";
        guide.hidden = false;
      } else {
        guide.textContent = "";
        guide.hidden = true;
      }
    }
  }

  function render(options, primary, choose, context = {}) {
    currentContext = context || {};
    currentOptions = options;
    nav.dataset.readerCount = options.length;
    header.hidden = options.length === 0;
    const rest = options
      .filter((option) => option !== primary)
      .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
    const hasPrimary = Boolean(primary && options.includes(primary));
    const ordered = hasPrimary ? [primary, ...rest] : rest;
    const nodes = ordered.map((option) => {
      const isDefault = option === primary;
      const link = document.createElement("a");
      link.href = option.url;
      link.dataset.readerKind = option.kind;
      link.dataset.readerCandidate = "";
      link.toggleAttribute("data-reader-default", isDefault);
      const detail = option.kind === "app" ? option.count + "問" : option.question ? "Q" + option.question : "";
      const roleText = isDefault
        ? (currentContext.returnToOrigin ? "元の教材へ戻る" : currentContext.branched ? "もとの流れのつづき" : "通常のつづき")
        : "";
      const caption = [TYPES[option.kind], detail].filter(Boolean).join(" · ");
      const roleSuffix = isDefault && roleText ? `（${roleText}）` : "";
      link.setAttribute("aria-label", `${caption}、${option.label}${roleSuffix}`);

      const head = document.createElement("div");
      head.className = "atlas-reader-card-head";
      const meta = document.createElement("div");
      meta.className = "atlas-reader-choice-meta";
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
      meta.append(type);
      if (isDefault) {
        const role = document.createElement("span");
        role.className = "atlas-reader-role";
        role.setAttribute("aria-hidden", "true");
        role.textContent = roleText;
        meta.append(role);
      }
      const selectedPill = document.createElement("span");
      selectedPill.className = "atlas-reader-selected-pill";
      selectedPill.setAttribute("aria-hidden", "true");
      selectedPill.textContent = "選択中";
      head.append(meta, selectedPill);

      const title = document.createElement("strong");
      title.className = "atlas-reader-sheet-title";
      title.textContent = option.label;
      const preview = document.createElement("div");
      preview.className = "atlas-reader-preview";
      preview.setAttribute("aria-hidden", "true");
      const subtitle = document.createElement("b");
      const excerpt = document.createElement("p");
      preview.append(subtitle, excerpt);
      const action = document.createElement("span");
      action.className = "atlas-reader-card-action";
      action.setAttribute("aria-hidden", "true");
      const actionWide = document.createElement("span");
      actionWide.className = "atlas-reader-action-wide";
      const actionCompact = document.createElement("span");
      actionCompact.className = "atlas-reader-action-compact";
      action.append(actionWide, actionCompact);

      const surface = document.createElement("div");
      surface.className = "atlas-reader-sheet";
      const copy = document.createElement("div");
      copy.className = "atlas-reader-sheet-copy";
      copy.append(head, title, preview, action);
      surface.append(copy);
      link.append(surface);
      optionByLink.set(link, option);

      const resource = load(option);
      resource.preview ??= resource.source.then((root) => readOpening(root, option)).catch(() => ({}));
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
    });

    if (ordered.length >= 2 && hasPrimary) {
      const divider = document.createElement("div");
      divider.className = "atlas-reader-branch-divider";
      divider.setAttribute("aria-hidden", "true");
      const dividerLabel = document.createElement("span");
      dividerLabel.textContent = rest.some((option) => option.kind === "app" || option.kind === "lab")
        ? "関連教材・演習に切り替える"
        : "別の教材に切り替える";
      divider.append(dividerLabel);
      sheets.replaceChildren(nodes[0], divider, ...nodes.slice(1));
    } else {
      sheets.replaceChildren(...nodes);
    }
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
  const SELECT_SCALE = 1.025;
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
    const multiRow = count >= 2;
    const height = bottom - top;
    // Leave room to read both tiers before expanding the selected sheet.
    const travel = multiRow
      ? Math.max(150, Math.min(innerHeight * .32, innerHeight - height - 120))
      : Math.max(innerHeight * .52, (height + 64) / (1 - release));
    const blend = element ? clamp((approach - innerHeight * .96 + travel) / travel) : 0;
    const progress = clamp((approach / innerHeight - .12) / .77);
    // Keep lift uniform and smaller than the row gap so lifted cards never collide with rows above.
    const lift = multiRow ? -2 - progress * 7 : -3 - progress * 22;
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
    const isFullWidthPrimary = multiRow && link?.hasAttribute("data-reader-default");
    const selectScale = isFullWidthPrimary ? 1 : SELECT_SCALE;
    const startWidth = Math.min(page.width, card.width * selectScale);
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
