import { extractArticle, startContentReader } from "../assets/content-reader.js?v=20261201";

const content = document.querySelector("#lecture-content");
const sectionNav = document.querySelector("#section-nav");
const toc = Array.from(sectionNav.querySelectorAll("a[data-section-id]"), (link, index) => ({
  key: link.dataset.sectionId, url: link.href, link, index,
  title: link.lastChild.textContent.trim(),
}));
const tocById = new Map(toc.map((item) => [item.key, item]));
const sectionScrollCue = window.StudyAtlasScrollHints?.init(sectionNav, { variant: "section", currentSelector: ".is-active" });

function addTermLinks(section) {
  const registry = window.StudyAtlasTermGuides;
  if (!registry) return;

  const emphasis = ".lecture-emphasis, strong, b";
  const excluded = "a, button, summary, pre, code, kbd, samp, script, style, [hidden]";
  const candidates = `${emphasis}, [data-term-tags]`;

  const guides = new Map();
  for (const term of section.querySelectorAll(`.section-body :is(${candidates})`)) {
    if (!term.closest(emphasis) || term.closest(excluded) || term.querySelector(`${excluded}, ${candidates}`)) continue;
    const text = term.textContent.trim().replace(/\s+/g, " ");
    const relatedTags = term.dataset.termTags?.split("|") ?? [];
    const tag = [text, ...relatedTags].find((candidate) => Object.hasOwn(registry, candidate));
    if (!tag) continue;

    const url = registry[tag].url;
    const exactMatch = text === tag;
    const visible = !term.closest("details:not([open])");
    // Prefer the guide's own term, then a place visible without opening details.
    const priority = Number(exactMatch) * 2 + Number(visible);
    if (!guides.has(url) || priority > guides.get(url).priority) {
      guides.set(url, { term, text, tag, priority });
    }
  }

  for (const [url, { term, text, tag }] of guides) {
    const link = document.createElement("a");
    link.className = "lecture-term-link";
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener";
    const description = text === tag ? "用語解説" : `関連する用語解説「${tag}」`;
    link.setAttribute("aria-label", `${text}（${description}、新しいタブ）`);

    const marker = document.createElement("span");
    marker.className = "lecture-term-link__marker";
    marker.setAttribute("aria-hidden", "true");
    marker.textContent = "➚";
    link.append(...term.childNodes, marker);
    term.append(link);
  }
}

const animations = new Set();
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const pauseAnimations = () => animations.forEach((video) => video.pause());

function mountAnimation(video) {
  animations.add(video);
  const figure = video.closest(".raster-figure");
  const caption = figure?.querySelector("figcaption");
  const expandButton = document.createElement("button");
  expandButton.type = "button";
  expandButton.className = "lecture-animation__expand";
  expandButton.textContent = "動画を拡大";
  expandButton.setAttribute("aria-label", `${video.getAttribute("aria-label") || "アニメーション"}を拡大表示`);
  (caption || figure || video.parentElement)?.appendChild(expandButton);
  expandButton.addEventListener("click", async () => {
    try {
      if (video.requestFullscreen) await video.requestFullscreen();
      else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
    } catch (_error) {
      video.scrollIntoView({ block: "center" });
    }
  });
  if (mediaObserver) mediaObserver.observe(video);
}

const mediaObserver = "IntersectionObserver" in window
  ? new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      const video = entry.target;
      if (entry.isIntersecting) {
        if (!reduceMotion.matches) video.play().catch(() => {});
      } else {
        video.pause();
      }
    });
  }, { rootMargin: "320px 0px", threshold: 0.01 })
  : null;
reduceMotion.addEventListener?.("change", (event) => {
  if (event.matches) pauseAnimations();
});

function createFigureLightbox() {
  const lightbox = document.createElement("dialog");
  lightbox.className = "figure-lightbox";
  lightbox.setAttribute("aria-label", "図版を拡大表示。マウスホイールまたはピンチ操作で拡大縮小できます");
  lightbox.innerHTML = `
    <div class="figure-lightbox__inner">
      <div class="figure-lightbox__toolbar"><button class="figure-lightbox__close" type="button">閉じる</button></div>
      <div class="figure-lightbox__viewport" tabindex="0" role="group" aria-label="図版表示領域">
        <div class="figure-lightbox__canvas"><img class="figure-lightbox__image" alt=""></div>
      </div>
      <p class="figure-lightbox__caption"></p>
    </div>`;
  document.body.appendChild(lightbox);

  const viewport = lightbox.querySelector(".figure-lightbox__viewport");
  const canvas = lightbox.querySelector(".figure-lightbox__canvas");
  const lightboxImage = lightbox.querySelector(".figure-lightbox__image");
  const lightboxCaption = lightbox.querySelector(".figure-lightbox__caption");
  const closeButton = lightbox.querySelector(".figure-lightbox__close");
  const minZoom = () => fitScale;
  const maxZoom = () => Math.max(fitScale * 4, fitScale + 0.5);
  let fitScale = 1;
  let zoomScale = 1;
  let offsetX = 0;
  let offsetY = 0;
  let imageReady = false;
  let panStart = null;
  let pinchStart = null;
  let pinchInProgress = false;
  let lastTap = null;
  let lastPointerDoubleTapAt = 0;
  const activePointers = new Map();
  let lastTrigger = null;

  const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));

  const clampOffsets = () => {
    if (!imageReady) return;
    const maxX = Math.max(0, (lightboxImage.naturalWidth * zoomScale - viewport.clientWidth) / 2);
    const maxY = Math.max(0, (lightboxImage.naturalHeight * zoomScale - viewport.clientHeight) / 2);
    offsetX = clamp(offsetX, -maxX, maxX);
    offsetY = clamp(offsetY, -maxY, maxY);
  };

  const renderImage = () => {
    if (!imageReady) return;
    canvas.style.width = `${lightboxImage.naturalWidth * zoomScale}px`;
    canvas.style.height = `${lightboxImage.naturalHeight * zoomScale}px`;
    canvas.style.left = `calc(50% + ${offsetX}px)`;
    canvas.style.top = `calc(50% + ${offsetY}px)`;
    viewport.classList.toggle("is-zoomed", zoomScale > fitScale + 0.001);
  };

  const fitImage = () => {
    if (!lightboxImage.naturalWidth || !lightboxImage.naturalHeight || !viewport.clientWidth || !viewport.clientHeight) return;
    fitScale = Math.min(1, viewport.clientWidth / lightboxImage.naturalWidth, viewport.clientHeight / lightboxImage.naturalHeight);
    zoomScale = fitScale;
    offsetX = 0;
    offsetY = 0;
    imageReady = true;
    lightboxImage.classList.add("is-ready");
    renderImage();
  };

  const resetImageView = () => {
    zoomScale = fitScale;
    offsetX = 0;
    offsetY = 0;
    renderImage();
  };

  const zoomAt = (clientX, clientY, requestedScale) => {
    if (!imageReady) return;
    const rect = viewport.getBoundingClientRect();
    const pointerX = clientX - rect.left - rect.width / 2;
    const pointerY = clientY - rect.top - rect.height / 2;
    const nextScale = clamp(requestedScale, minZoom(), maxZoom());
    const imagePointX = (pointerX - offsetX) / zoomScale;
    const imagePointY = (pointerY - offsetY) / zoomScale;
    zoomScale = nextScale;
    offsetX = pointerX - imagePointX * zoomScale;
    offsetY = pointerY - imagePointY * zoomScale;
    clampOffsets();
    renderImage();
  };

  const pointerDistance = (first, second) => Math.hypot(second.x - first.x, second.y - first.y);
  const pointerMidpoint = (first, second) => ({ x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 });

  const beginPinch = () => {
    const points = Array.from(activePointers.values());
    if (points.length < 2 || !imageReady) return;
    const [first, second] = points;
    const midpoint = pointerMidpoint(first, second);
    const rect = viewport.getBoundingClientRect();
    const midpointX = midpoint.x - rect.left - rect.width / 2;
    const midpointY = midpoint.y - rect.top - rect.height / 2;
    pinchStart = {
      distance: Math.max(1, pointerDistance(first, second)),
      scale: zoomScale,
      imagePointX: (midpointX - offsetX) / zoomScale,
      imagePointY: (midpointY - offsetY) / zoomScale
    };
    pinchInProgress = true;
    panStart = null;
  };

  const continuePinch = () => {
    const points = Array.from(activePointers.values());
    if (points.length < 2 || !pinchStart) return;
    const [first, second] = points;
    const midpoint = pointerMidpoint(first, second);
    const rect = viewport.getBoundingClientRect();
    const midpointX = midpoint.x - rect.left - rect.width / 2;
    const midpointY = midpoint.y - rect.top - rect.height / 2;
    zoomScale = clamp(pinchStart.scale * pointerDistance(first, second) / pinchStart.distance, minZoom(), maxZoom());
    offsetX = midpointX - pinchStart.imagePointX * zoomScale;
    offsetY = midpointY - pinchStart.imagePointY * zoomScale;
    clampOffsets();
    renderImage();
  };

  const toggleDoubleZoom = (clientX, clientY) => {
    if (!imageReady) return;
    if (zoomScale > fitScale + 0.001) {
      resetImageView();
      return;
    }
    zoomAt(clientX, clientY, Math.min(maxZoom(), fitScale * 2));
  };

  const closeLightbox = () => {
    if (typeof lightbox.close === "function" && lightbox.open) lightbox.close();
    else {
      lightbox.removeAttribute("open");
      lightbox.classList.remove("is-open");
      lightboxImage.removeAttribute("src");
      lightboxImage.classList.remove("is-ready");
      imageReady = false;
      lastTap = null;
      pinchInProgress = false;
      if (lastTrigger) lastTrigger.focus();
    }
  };

  const openLightbox = (trigger, image, caption) => {
    lastTrigger = trigger;
    imageReady = false;
    lastTap = null;
    pinchInProgress = false;
    lightboxImage.classList.remove("is-ready");
    lightboxImage.style.width = "";
    lightboxImage.style.height = "";
    lightboxImage.src = image.currentSrc || image.src;
    lightboxImage.alt = image.alt;
    lightboxCaption.textContent = caption;
    if (typeof lightbox.showModal === "function") lightbox.showModal();
    else {
      lightbox.setAttribute("open", "");
      lightbox.classList.add("is-open");
    }
    if (lightboxImage.complete) window.requestAnimationFrame(fitImage);
    closeButton.focus();
  };

  lightboxImage.addEventListener("load", fitImage);
  closeButton.addEventListener("click", closeLightbox);
  lightbox.addEventListener("click", (event) => {
    if (event.target === lightbox) closeLightbox();
  });
  lightbox.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeLightbox();
  });
  lightbox.addEventListener("close", () => {
    lightboxImage.removeAttribute("src");
    lightboxImage.classList.remove("is-ready");
    imageReady = false;
    lastTap = null;
    pinchInProgress = false;
    if (lastTrigger) lastTrigger.focus();
  });

  viewport.addEventListener("wheel", (event) => {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.16 : 1 / 1.16;
    zoomAt(event.clientX, event.clientY, zoomScale * factor);
  }, { passive: false });

  viewport.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, moved: false });
    viewport.setPointerCapture?.(event.pointerId);
    if (activePointers.size >= 2) beginPinch();
    else panStart = { id: event.pointerId, x: event.clientX, y: event.clientY, offsetX, offsetY };
  });

  viewport.addEventListener("pointermove", (event) => {
    if (!activePointers.has(event.pointerId)) return;
    event.preventDefault();
    const pointer = activePointers.get(event.pointerId);
    activePointers.set(event.pointerId, {
      ...pointer,
      x: event.clientX,
      y: event.clientY,
      moved: pointer.moved || Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) > 10
    });
    if (activePointers.size >= 2) {
      continuePinch();
    } else if (panStart && panStart.id === event.pointerId && imageReady) {
      offsetX = panStart.offsetX + event.clientX - panStart.x;
      offsetY = panStart.offsetY + event.clientY - panStart.y;
      clampOffsets();
      renderImage();
    }
  });

  const endPointer = (event) => {
    const pointer = activePointers.get(event.pointerId);
    const wasTap = pointer && !pointer.moved;
    activePointers.delete(event.pointerId);
    if (viewport.hasPointerCapture?.(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
    if (activePointers.size >= 2) {
      beginPinch();
    } else if (activePointers.size === 1) {
      const [remainingId, remaining] = Array.from(activePointers.entries())[0];
      panStart = { id: remainingId, x: remaining.x, y: remaining.y, offsetX, offsetY };
      pinchStart = null;
    } else {
      panStart = null;
      pinchStart = null;
      if (event.pointerType !== "mouse") {
        if (wasTap && !pinchInProgress) {
          const now = performance.now();
          const closeToPrevious = lastTap && now - lastTap.time < 360 && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 36;
          if (closeToPrevious) {
            lastPointerDoubleTapAt = now;
            lastTap = null;
            toggleDoubleZoom(event.clientX, event.clientY);
          } else {
            lastTap = { time: now, x: event.clientX, y: event.clientY };
          }
        } else {
          lastTap = null;
        }
      }
      pinchInProgress = false;
    }
  };

  viewport.addEventListener("pointerup", endPointer);
  viewport.addEventListener("pointercancel", endPointer);
  viewport.addEventListener("dragstart", (event) => event.preventDefault());
  viewport.addEventListener("dblclick", (event) => {
    if (performance.now() - lastPointerDoubleTapAt < 600) return;
    event.preventDefault();
    toggleDoubleZoom(event.clientX, event.clientY);
  });

  lightbox.addEventListener("keydown", (event) => {
    if (["+", "=", "-", "0", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) event.preventDefault();
    const rect = viewport.getBoundingClientRect();
    if (event.key === "+" || event.key === "=") zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, zoomScale * 1.16);
    if (event.key === "-") zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, zoomScale / 1.16);
    if (event.key === "0") resetImageView();
    if (event.key === "ArrowLeft") { offsetX += 40; clampOffsets(); renderImage(); }
    if (event.key === "ArrowRight") { offsetX -= 40; clampOffsets(); renderImage(); }
    if (event.key === "ArrowUp") { offsetY += 40; clampOffsets(); renderImage(); }
    if (event.key === "ArrowDown") { offsetY -= 40; clampOffsets(); renderImage(); }
  });

  window.addEventListener("resize", () => {
    if (!lightbox.open || !imageReady) return;
    const wasFit = Math.abs(zoomScale - fitScale) < 0.001;
    const previousScale = zoomScale;
    fitScale = Math.min(1, viewport.clientWidth / lightboxImage.naturalWidth, viewport.clientHeight / lightboxImage.naturalHeight);
    zoomScale = wasFit ? fitScale : Math.max(fitScale, previousScale);
    clampOffsets();
    renderImage();
  });

  return (figure) => {
    if (figure.querySelector("video")) return;
    const image = figure.querySelector("img");
    if (!image) return;
    const caption = figure.querySelector("figcaption");
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "figure-zoom-trigger";
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-label", `${image.alt}を拡大表示`);
    const media = image.closest("picture") || image;
    media.replaceWith(trigger);
    trigger.appendChild(media);
    trigger.addEventListener("click", () => openLightbox(trigger, image, caption ? caption.textContent.trim() : image.alt));
  };
}

const firstUnit = content.querySelector("[data-lecture-unit]");
const mounted = new Map();
let mountFigure;
const neighbor = (article, offset) => toc[tocById.get(article.key).index + offset];

const edges = Object.fromEntries(["previous", "next"].map((direction) => {
  const element = content.querySelector(`[data-lecture-edge="${direction}"]`);
  return [direction, {
    element,
    link: element.querySelector("a"),
    status: element.querySelector('[role="status"]'),
    retry: element.querySelector("button"),
    label: direction === "previous" ? "前の節" : "次の節",
  }];
}));

function updateEdge(edge, item) {
  edge.element.hidden = !item;
  if (item) {
    edge.link.href = item.url;
    edge.link.textContent = `${edge.label}　${item.title}`;
  }
}

const mobilePosition = document.createElement("div");
mobilePosition.className = "mobile-lecture-position";
mobilePosition.innerHTML = `
  <button class="mobile-lecture-position__toggle" type="button" aria-expanded="false" aria-controls="mobile-lecture-sections">
    <span class="mobile-lecture-position__field"></span>
    <span class="mobile-lecture-position__count"></span>
    <strong class="mobile-lecture-position__title"></strong>
    <span aria-hidden="true">⌄</span>
  </button>
  <nav class="mobile-lecture-position__panel" id="mobile-lecture-sections" aria-label="この分野の節" hidden></nav>`;
document.body.append(mobilePosition);
const mobileToggle = mobilePosition.querySelector("button");
const mobilePanel = mobilePosition.querySelector("nav");
const mobileTitle = mobilePosition.querySelector(".mobile-lecture-position__title");
const mobileCount = mobilePosition.querySelector(".mobile-lecture-position__count");
mobilePosition.querySelector(".mobile-lecture-position__field").textContent = document.querySelector("#hero-title").textContent;

for (const item of toc) {
  const link = item.link.cloneNode(false);
  const number = document.createElement("span");
  number.textContent = `${item.index + 1} / ${toc.length}`;
  link.append(number, item.title);
  item.mobileLink = link;
  mobilePanel.append(link);
}

function closeMobilePanel(restoreFocus = false) {
  mobilePanel.hidden = true;
  mobileToggle.setAttribute("aria-expanded", "false");
  if (restoreFocus) mobileToggle.focus();
}

mobileToggle.addEventListener("click", () => {
  const opening = mobilePanel.hidden;
  mobilePanel.hidden = !opening;
  mobileToggle.setAttribute("aria-expanded", String(opening));
  if (opening) (mobilePanel.querySelector("a[aria-current]") || mobilePanel.querySelector("a"))?.focus();
});
mobilePosition.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || mobilePanel.hidden) return;
  event.preventDefault();
  closeMobilePanel(true);
});

function followContents(event) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest("a[data-section-id]");
  const article = mounted.get(link?.dataset.sectionId);
  if (!article) return;
  event.preventDefault();
  if (mobilePanel.contains(link)) closeMobilePanel(true);
  article.element.scrollIntoView({ block: "start", behavior: "instant" });
  if (location.pathname === new URL(article.url).pathname && location.hash) {
    history.replaceState(history.state, "", article.url);
  }
}
sectionNav.addEventListener("click", followContents);
mobilePanel.addEventListener("click", followContents);

const backToTop = document.createElement("button");
backToTop.type = "button";
backToTop.className = "lecture-back-to-top";
backToTop.setAttribute("aria-label", "ページの先頭へ戻る");
backToTop.textContent = "↑";
backToTop.addEventListener("click", () => window.scrollTo({ top: 0, behavior: reduceMotion.matches ? "auto" : "smooth" }));
document.body.append(backToTop);

function revealHash() {
  let id;
  try {
    id = decodeURIComponent(location.hash.slice(1));
  } catch {
    return;
  }
  const target = document.getElementById(id);
  if (!target?.closest("[data-lecture-unit]")) return;
  for (let parent = target.parentElement; parent && parent !== content; parent = parent.parentElement) {
    if (parent.matches("details")) parent.open = true;
  }
  target.scrollIntoView({ block: "start", behavior: "instant" });
}

// Resolve old deep links before starting the reader's active-position tracking.
revealHash();
window.addEventListener("hashchange", revealHash);
const initial = tocById.get(firstUnit.dataset.lectureUnit);
const reader = startContentReader({
  first: { ...initial, title: document.title, element: firstUnit },
  start: edges.previous.element,
  end: edges.next.element,
  selectPrevious: ({ first }) => neighbor(first, -1),
  selectNext: ({ last }) => neighbor(last, 1),
  prepare(html, candidate, url) {
    // IDs are shared with legacy fragment URLs and checked for uniqueness per field at build time.
    const { element, title } = extractArticle(html, { selector: "[data-lecture-unit]", url, namespace: "" });
    if (element.dataset.lectureUnit !== candidate.key) throw new Error("Section markup does not match");
    return { key: candidate.key, title, url: url.href, element };
  },
  onMount(article) {
    const { key, element } = article;
    mounted.set(key, article);
    addTermLinks(element);
    element.querySelectorAll("video.lecture-animation").forEach(mountAnimation);
    element.querySelectorAll(".raster-figure:has(img):not(:has(video))").forEach((figure) => {
      mountFigure ??= createFigureLightbox();
      mountFigure(figure);
    });
    element.querySelectorAll("[data-manual-ad]").forEach((slot) => window.StudyAtlasInitializeAdSlot?.(slot));

    const first = tocById.get(content.querySelector("[data-lecture-unit]").dataset.lectureUnit);
    const last = tocById.get(edges.next.element.previousElementSibling.dataset.lectureUnit);
    updateEdge(edges.previous, neighbor(first, -1));
    updateEdge(edges.next, neighbor(last, 1));
  },
  onActive({ key }) {
    for (const item of toc) {
      const current = item.key === key;
      for (const link of [item.link, item.mobileLink]) {
        link.classList.toggle("is-active", current);
        if (current) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
      }
    }
    const item = tocById.get(key);
    mobileCount.textContent = `${item.index + 1} / ${toc.length}`;
    mobileTitle.textContent = item.title;
    sectionScrollCue?.reveal(item.link);
  },
  onViewportChange() {
    backToTop.classList.toggle("is-visible", window.scrollY > 720);
  },
  onStatus(state, direction) {
    const edge = edges[direction];
    const label = state === "error" ? `${edge.label}を読み込めませんでした。`
      : state === "loading" ? `${edge.label}を読み込んでいます…` : "";
    if (edge.status.textContent !== label) edge.status.textContent = label;
    edge.retry.hidden = state !== "error";
  },
  onDispose() {
    mediaObserver?.disconnect();
    pauseAnimations();
    animations.clear();
  },
});
for (const [direction, edge] of Object.entries(edges)) {
  edge.retry.addEventListener("click", () => reader.reconsider(direction));
}
