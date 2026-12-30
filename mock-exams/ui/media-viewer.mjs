const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_DISTANCE = 36;
const MOVE_THRESHOLD = 10;
const FIT_PADDING = 12;

const SVG_STYLE_PROPS = [
  "fill",
  "fillOpacity",
  "stroke",
  "strokeWidth",
  "strokeOpacity",
  "strokeDasharray",
  "strokeLinecap",
  "strokeLinejoin",
  "opacity",
  "visibility",
];

const SVG_TEXT_STYLE_PROPS = [
  "fontSize",
  "fontWeight",
  "fontStyle",
  "fontFamily",
  "textAnchor",
  "dominantBaseline",
  "letterSpacing",
];

const INTERACTIVE_SELECTOR =
  "[data-field], [data-choice-fields], a, button, summary, input, select, textarea";

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

export function computeEffectiveDimensions(natW, natH, rotated = false) {
  return {
    width: rotated ? natH : natW,
    height: rotated ? natW : natH,
  };
}

export function computeFitScale(
  natW,
  natH,
  viewportW,
  viewportH,
  padding = FIT_PADDING,
) {
  const safeNatW = Math.max(1, natW);
  const safeNatH = Math.max(1, natH);
  const usableW = Math.max(1, viewportW - padding * 2);
  const usableH = Math.max(1, viewportH - padding * 2);
  return Math.min(usableW / safeNatW, usableH / safeNatH);
}

export function clampOffsets(
  offsetX,
  offsetY,
  effW,
  effH,
  scale,
  viewportW,
  viewportH,
) {
  const maxX = Math.max(0, (effW * scale - viewportW) / 2);
  const maxY = Math.max(0, (effH * scale - viewportH) / 2);
  return {
    offsetX: clamp(offsetX, -maxX, maxX) || 0,
    offsetY: clamp(offsetY, -maxY, maxY) || 0,
  };
}

export function computeZoomAt({
  pointerX,
  pointerY,
  currentScale,
  targetScale,
  minScale,
  maxScale,
  offsetX,
  offsetY,
  effW,
  effH,
  viewportW,
  viewportH,
}) {
  const safeCurrent = Math.max(0.0001, currentScale);
  const nextScale = clamp(targetScale, minScale, maxScale);
  const contentX = (pointerX - offsetX) / safeCurrent;
  const contentY = (pointerY - offsetY) / safeCurrent;
  const clamped = clampOffsets(
    pointerX - contentX * nextScale,
    pointerY - contentY * nextScale,
    effW,
    effH,
    nextScale,
    viewportW,
    viewportH,
  );
  return {
    scale: nextScale,
    offsetX: clamped.offsetX,
    offsetY: clamped.offsetY,
  };
}

export function computePinchTransform({
  startDistance,
  currentDistance,
  startScale,
  minScale,
  maxScale,
  contentPointX,
  contentPointY,
  midpointX,
  midpointY,
  effW,
  effH,
  viewportW,
  viewportH,
}) {
  const safeStartDistance = Math.max(1, startDistance);
  const nextScale = clamp(
    (startScale * currentDistance) / safeStartDistance,
    minScale,
    maxScale,
  );
  const clamped = clampOffsets(
    midpointX - contentPointX * nextScale,
    midpointY - contentPointY * nextScale,
    effW,
    effH,
    nextScale,
    viewportW,
    viewportH,
  );
  return {
    scale: nextScale,
    offsetX: clamped.offsetX,
    offsetY: clamped.offsetY,
  };
}

export function computeInitialView({
  natW,
  natH,
  viewportW,
  viewportH,
  kind = "visual",
  inlineWidth = 0,
  rotated = false,
}) {
  const { width: effW, height: effH } = computeEffectiveDimensions(
    natW,
    natH,
    rotated,
  );
  const fitScale = computeFitScale(effW, effH, viewportW, viewportH, FIT_PADDING);
  const minScale = fitScale;
  const maxScale = Math.max(fitScale * 5, 3.5);

  let scale = viewportW >= 800 ? Math.min(fitScale, 1.5) : fitScale;
  let offsetX = 0;
  let offsetY = 0;

  if (kind === "table" && !rotated && effW > viewportW * 1.1) {
    const targetScale = Math.max(
      fitScale * 1.45,
      Math.min(1.0, Math.max(viewportW * 1.35, 560) / effW),
    );
    scale = clamp(targetScale, minScale, maxScale);
    const maxX = Math.max(0, (effW * scale - viewportW) / 2);
    const maxY = Math.max(0, (effH * scale - viewportH) / 2);
    offsetX = maxX;
    offsetY = maxY;
  } else if (kind === "table") {
    scale = clamp(Math.min(fitScale, 1.25), minScale, maxScale);
  } else if (
    kind === "visual" &&
    !rotated &&
    viewportW < 800 &&
    effW / Math.max(1, effH) >= 2.0 &&
    effH * fitScale < viewportH * 0.35 &&
    inlineWidth >= viewportW * 0.75
  ) {
    const targetScale = Math.max(fitScale * 1.65, (viewportH * 0.42) / effH);
    scale = clamp(targetScale, minScale, maxScale);
    const maxX = Math.max(0, (effW * scale - viewportW) / 2);
    offsetX = maxX;
    offsetY = 0;
  }

  return { fitScale, minScale, maxScale, scale, offsetX, offsetY };
}

function pointerDistance(first, second) {
  return Math.hypot(second.x - first.x, second.y - first.y);
}

function pointerMidpoint(first, second) {
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
}

function resolveUrl(raw, baseURI) {
  if (!raw) return "";
  try {
    return new URL(raw, baseURI).href;
  } catch {
    return raw;
  }
}

function cleanText(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function convertFieldsReadOnly(root) {
  for (const field of root.querySelectorAll("[data-field]")) {
    field.setAttribute("data-zoom-field", field.getAttribute("data-field") || "");
    field.removeAttribute("data-field");
    field.removeAttribute("tabindex");
    field.removeAttribute("role");
    field.removeAttribute("id");
  }
  for (const choice of root.querySelectorAll("[data-choice-fields]")) {
    choice.removeAttribute("data-choice-fields");
    choice.removeAttribute("tabindex");
    choice.removeAttribute("role");
  }
}

function cloneSvgWithComputedStyles(sourceSvg) {
  const sourceDoc = sourceSvg.ownerDocument;
  const sourceWin = sourceDoc?.defaultView;
  const baseURI = sourceDoc?.baseURI || location.href;
  const clone = sourceSvg.cloneNode(true);

  if (sourceWin) {
    const srcEls = [sourceSvg, ...sourceSvg.querySelectorAll("*")];
    const dstEls = [clone, ...clone.querySelectorAll("*")];
    const count = Math.min(srcEls.length, dstEls.length);
    for (let i = 0; i < count; i++) {
      const srcEl = srcEls[i];
      const dstEl = dstEls[i];
      const tag = srcEl.tagName?.toLowerCase();
      if (tag === "defs" || tag === "style" || tag === "title" || tag === "desc") {
        continue;
      }
      const computed = sourceWin.getComputedStyle(srcEl);
      if (i > 0) {
        for (const prop of SVG_STYLE_PROPS) {
          const val = computed[prop];
          if (val && val !== "") dstEl.style[prop] = val;
        }
        if (tag === "text" || tag === "tspan") {
          for (const prop of SVG_TEXT_STYLE_PROPS) {
            const val = computed[prop];
            if (val && val !== "") dstEl.style[prop] = val;
          }
        }
      }
      if (tag === "image") {
        const href =
          srcEl.getAttribute("href") ||
          srcEl.getAttributeNS("http://www.w3.org/1999/xlink", "href");
        if (href) {
          const abs = resolveUrl(href, baseURI);
          dstEl.setAttribute("href", abs);
          dstEl.removeAttributeNS("http://www.w3.org/1999/xlink", "href");
        }
      }
    }
  }

  let vbW = 0;
  let vbH = 0;
  const vb = sourceSvg.viewBox?.baseVal;
  if (vb && vb.width > 0 && vb.height > 0) {
    vbW = vb.width;
    vbH = vb.height;
    if (!clone.getAttribute("viewBox")) {
      clone.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.width} ${vb.height}`);
    }
  } else {
    const rect = sourceSvg.getBoundingClientRect();
    vbW =
      parseFloat(sourceSvg.getAttribute("width")) || rect.width || 600;
    vbH =
      parseFloat(sourceSvg.getAttribute("height")) || rect.height || 400;
    clone.setAttribute("viewBox", `0 0 ${vbW} ${vbH}`);
  }

  clone.removeAttribute("width");
  clone.removeAttribute("height");
  clone.style.width = "100%";
  clone.style.height = "100%";
  clone.style.minWidth = "0";
  clone.style.maxWidth = "none";
  clone.style.display = "block";
  clone.classList.add("media-viewer__svg");

  return { node: clone, natW: vbW, natH: vbH };
}

function buildDiagramCanvasClone(sourceCanvas) {
  const sourceDoc = sourceCanvas.ownerDocument;
  const baseURI = sourceDoc?.baseURI || location.href;
  const clone = sourceCanvas.cloneNode(true);
  const srcImg = sourceCanvas.querySelector("img");
  const dstImg = clone.querySelector("img");
  let aspect = 1.5;

  const ar = sourceCanvas.style.aspectRatio || "";
  const arMatch = /([\d.]+)\s*\/\s*([\d.]+)/.exec(ar);
  if (arMatch && Number(arMatch[2]) > 0) {
    aspect = Number(arMatch[1]) / Number(arMatch[2]);
  } else if (srcImg?.naturalWidth && srcImg?.naturalHeight) {
    aspect = srcImg.naturalWidth / srcImg.naturalHeight;
  } else {
    const r = sourceCanvas.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) aspect = r.width / r.height;
  }

  if (srcImg && dstImg) {
    const absSrc = srcImg.currentSrc || resolveUrl(srcImg.getAttribute("src"), baseURI);
    dstImg.src = absSrc;
    dstImg.alt = srcImg.alt || "";
    dstImg.draggable = false;
  }

  convertFieldsReadOnly(clone);
  clone.style.width = "100%";
  clone.style.height = "100%";
  clone.style.maxWidth = "none";

  const rawNatW = srcImg?.naturalWidth || 640;
  const baseW = Math.min(Math.max(rawNatW, 640), 960);
  const baseH = Math.max(1, Math.round(baseW / aspect));

  return { node: clone, natW: baseW, natH: baseH };
}

function buildTableSheetClone(tableEl, note = "") {
  const sourceDoc = tableEl.ownerDocument;
  const sourceWin = sourceDoc?.defaultView;
  const baseURI = sourceDoc?.baseURI || location.href;

  const sheet = document.createElement("div");
  sheet.className = "figure-table-sheet";

  const clone = tableEl.cloneNode(true);
  clone.classList.remove("table-fit-measure", "mobilewide", "widefirst");

  if (sourceWin) {
    const srcCells = tableEl.querySelectorAll("th, td");
    const dstCells = clone.querySelectorAll("th, td");
    const count = Math.min(srcCells.length, dstCells.length);
    for (let i = 0; i < count; i++) {
      const align = sourceWin.getComputedStyle(srcCells[i]).textAlign;
      if (align && align !== "start") {
        dstCells[i].style.textAlign = align;
      }
    }
  }

  const srcImgs = tableEl.querySelectorAll("img");
  const dstImgs = clone.querySelectorAll("img");
  for (let i = 0; i < Math.min(srcImgs.length, dstImgs.length); i++) {
    const absSrc =
      srcImgs[i].currentSrc || resolveUrl(srcImgs[i].getAttribute("src"), baseURI);
    dstImgs[i].src = absSrc;
    dstImgs[i].draggable = false;
  }

  convertFieldsReadOnly(clone);
  for (const el of clone.querySelectorAll("[id]")) el.removeAttribute("id");
  sheet.appendChild(clone);

  if (note) {
    const noteEl = document.createElement("p");
    noteEl.className = "figure-table-note";
    noteEl.textContent = note;
    sheet.appendChild(noteEl);
  }

  return sheet;
}

export function createMediaViewer(dialog) {
  if (!dialog) {
    return {
      openVisual: () => {},
      openTable: () => {},
      close: () => {},
    };
  }

  const titleEl = dialog.querySelector("#figure-title");
  const zoomOutBtn = dialog.querySelector("#figure-zoom-out");
  const zoomLevelEl = dialog.querySelector("#figure-zoom-level");
  const zoomInBtn = dialog.querySelector("#figure-zoom-in");
  const zoomResetBtn = dialog.querySelector("#figure-zoom-reset");
  const rotateBtn = dialog.querySelector("#figure-rotate");
  const closeBtn = dialog.querySelector("#close-figure");
  const viewport = dialog.querySelector(".figure-stage");
  const canvas = dialog.querySelector(".media-viewer__canvas");
  const hintEl = dialog.querySelector("#figure-hint");

  let mode = "visual"; // "image" | "svg" | "diagram" | "table"
  let contentKind = "visual"; // "visual" | "table"
  let natW = 0;
  let natH = 0;
  let inlineWidth = 0;
  let rotated = false;
  let fitScale = 1;
  let minScale = 1;
  let maxScale = 4;
  let zoomScale = 1;
  let offsetX = 0;
  let offsetY = 0;
  let ready = false;
  let panStart = null;
  let pinchStart = null;
  let pinchInProgress = false;
  let lastTap = null;
  let lastDoubleTapAt = 0;
  let lastTrigger = null;
  const activePointers = new Map();

  const effDims = () => computeEffectiveDimensions(natW, natH, rotated);

  const updateToolbar = () => {
    const ratio = fitScale > 0 ? Math.round((zoomScale / fitScale) * 100) : 100;
    if (zoomLevelEl) zoomLevelEl.textContent = `${ratio}%`;
    const atMin = zoomScale <= minScale + 0.001;
    const atMax = zoomScale >= maxScale - 0.001;
    if (zoomOutBtn) zoomOutBtn.disabled = !ready || atMin;
    if (zoomInBtn) zoomInBtn.disabled = !ready || atMax;
    if (zoomResetBtn) {
      zoomResetBtn.disabled =
        !ready || (atMin && Math.abs(offsetX) < 1 && Math.abs(offsetY) < 1);
    }
    if (rotateBtn) {
      rotateBtn.setAttribute("aria-pressed", String(rotated));
      rotateBtn.disabled = !ready;
    }
    if (viewport) {
      viewport.classList.toggle("is-zoomed", ready && zoomScale > fitScale + 0.001);
    }
    if (hintEl) {
      hintEl.textContent = rotated
        ? "ピンチ・ドラッグで拡大移動／画像の外をタップで閉じる（「回転」で元に戻ります）"
        : "ピンチ・ドラッグで拡大移動／画像の外をタップで閉じる";
    }
  };

  const render = () => {
    if (!ready || !canvas) return;
    canvas.style.left = `calc(50% + ${offsetX}px)`;
    canvas.style.top = `calc(50% + ${offsetY}px)`;
    if (mode === "image" || mode === "svg") {
      canvas.style.width = `${natW * zoomScale}px`;
      canvas.style.height = `${natH * zoomScale}px`;
      canvas.style.transform = rotated
        ? "translate(-50%, -50%) rotate(90deg)"
        : "translate(-50%, -50%)";
    } else {
      canvas.style.width = `${natW}px`;
      canvas.style.height = `${natH}px`;
      canvas.style.transform = rotated
        ? `translate(-50%, -50%) rotate(90deg) scale(${zoomScale})`
        : `translate(-50%, -50%) scale(${zoomScale})`;
    }
    updateToolbar();
  };

  const applyInitialView = (width, height, { keepRotate = false } = {}) => {
    const vpW = viewport?.clientWidth || 0;
    const vpH = viewport?.clientHeight || 0;
    if (!width || !height || !vpW || !vpH) return;
    natW = width;
    natH = height;
    if (!keepRotate) rotated = false;
    const view = computeInitialView({
      natW,
      natH,
      viewportW: vpW,
      viewportH: vpH,
      kind: contentKind,
      inlineWidth,
      rotated,
    });
    fitScale = view.fitScale;
    minScale = view.minScale;
    maxScale = view.maxScale;
    zoomScale = view.scale;
    offsetX = view.offsetX;
    offsetY = view.offsetY;
    ready = true;
    render();
  };

  const resetToFit = () => {
    if (!ready) return;
    zoomScale = fitScale;
    offsetX = 0;
    offsetY = 0;
    render();
  };

  const zoomAt = (clientX, clientY, targetScale) => {
    if (!ready || !viewport) return;
    const rect = viewport.getBoundingClientRect();
    const pointerX = clientX - rect.left - rect.width / 2;
    const pointerY = clientY - rect.top - rect.height / 2;
    const eff = effDims();
    const next = computeZoomAt({
      pointerX,
      pointerY,
      currentScale: zoomScale,
      targetScale,
      minScale,
      maxScale,
      offsetX,
      offsetY,
      effW: eff.width,
      effH: eff.height,
      viewportW: viewport.clientWidth,
      viewportH: viewport.clientHeight,
    });
    zoomScale = next.scale;
    offsetX = next.offsetX;
    offsetY = next.offsetY;
    render();
  };

  const zoomFromCenter = (factor) => {
    if (!ready || !viewport) return;
    const rect = viewport.getBoundingClientRect();
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, zoomScale * factor);
  };

  const toggleRotate = () => {
    if (!ready || !viewport) return;
    rotated = !rotated;
    const eff = effDims();
    fitScale = computeFitScale(
      eff.width,
      eff.height,
      viewport.clientWidth,
      viewport.clientHeight,
      FIT_PADDING,
    );
    minScale = fitScale;
    maxScale = Math.max(fitScale * 5, 3.5);
    zoomScale = fitScale;
    offsetX = 0;
    offsetY = 0;
    render();
  };

  const toggleDoubleZoom = (clientX, clientY) => {
    if (!ready) return;
    if (zoomScale > fitScale + 0.001) {
      resetToFit();
      return;
    }
    zoomAt(clientX, clientY, Math.min(maxScale, fitScale * 2.2));
  };

  const clearState = () => {
    activePointers.clear();
    panStart = null;
    pinchStart = null;
    pinchInProgress = false;
    lastTap = null;
    ready = false;
    rotated = false;
    natW = 0;
    natH = 0;
    if (canvas) {
      canvas.replaceChildren();
      canvas.style.width = "";
      canvas.style.height = "";
      canvas.style.left = "";
      canvas.style.top = "";
      canvas.style.transform = "";
    }
    updateToolbar();
  };

  const close = () => {
    if (dialog.open && typeof dialog.close === "function") {
      dialog.close();
    } else {
      dialog.removeAttribute("open");
      clearState();
      lastTrigger?.focus?.({ preventScroll: true });
    }
  };

  const showDialog = (title, trigger) => {
    clearState();
    lastTrigger = trigger || null;
    if (titleEl) titleEl.textContent = cleanText(title) || "図を拡大";
    if (!dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    }
    closeBtn?.focus?.({ preventScroll: true });
  };

  const openVisual = (sourceEl, { title = "図を拡大", trigger = null } = {}) => {
    if (!sourceEl || !canvas) return;
    const sourceDoc = sourceEl.ownerDocument;
    const baseURI = sourceDoc?.baseURI || location.href;
    const rect = sourceEl.getBoundingClientRect();
    inlineWidth = rect.width || 0;
    contentKind = "visual";

    showDialog(title, trigger || sourceEl);

    if (sourceEl.matches?.(".diagram-canvas")) {
      mode = "diagram";
      const { node, natW: w, natH: h } = buildDiagramCanvasClone(sourceEl);
      canvas.replaceChildren(node);
      requestAnimationFrame(() => {
        if (!dialog.open) return;
        applyInitialView(w, h);
      });
      return;
    }

    if (sourceEl.tagName?.toLowerCase() === "svg") {
      mode = "svg";
      const { node, natW: w, natH: h } = cloneSvgWithComputedStyles(sourceEl);
      canvas.replaceChildren(node);
      requestAnimationFrame(() => {
        if (!dialog.open) return;
        applyInitialView(w, h);
      });
      return;
    }

    if (sourceEl.tagName?.toLowerCase() === "img") {
      mode = "image";
      const img = document.createElement("img");
      img.className = "media-viewer__image";
      img.alt = sourceEl.alt || title || "";
      img.draggable = false;
      const src =
        sourceEl.currentSrc || resolveUrl(sourceEl.getAttribute("src"), baseURI);
      const fitLoaded = () => {
        if (!dialog.open || img.parentElement !== canvas) return;
        const w =
          img.naturalWidth ||
          Number(sourceEl.getAttribute("width")) ||
          rect.width ||
          600;
        const h =
          img.naturalHeight ||
          Number(sourceEl.getAttribute("height")) ||
          rect.height ||
          400;
        img.classList.add("is-ready");
        applyInitialView(w, h);
      };
      img.addEventListener("load", fitLoaded, { once: true });
      img.src = src;
      canvas.replaceChildren(img);
      if (img.complete && img.naturalWidth > 0) {
        requestAnimationFrame(fitLoaded);
      }
    }
  };

  const openTable = (
    tableEl,
    { title = "表を拡大", note = "", trigger = null } = {},
  ) => {
    if (!tableEl || !canvas) return;
    inlineWidth = tableEl.getBoundingClientRect().width || 0;
    contentKind = "table";
    mode = "table";

    showDialog(title, trigger || tableEl);
    const sheet = buildTableSheetClone(tableEl, note);
    canvas.style.width = "max-content";
    canvas.style.height = "auto";
    canvas.style.maxWidth = "960px";
    canvas.style.transform = "translate(-50%, -50%)";
    canvas.replaceChildren(sheet);

    const measureAndFit = () => {
      if (!dialog.open || sheet.parentElement !== canvas) return;
      const w = Math.max(240, Math.ceil(sheet.scrollWidth));
      const h = Math.max(80, Math.ceil(sheet.scrollHeight));
      canvas.style.maxWidth = "none";
      applyInitialView(w, h);
    };
    requestAnimationFrame(() => {
      measureAndFit();
      sheet.querySelectorAll("img").forEach((img) => {
        if (!img.complete) img.addEventListener("load", measureAndFit, { once: true });
      });
    });
  };

  const beginPinch = () => {
    const points = Array.from(activePointers.values());
    if (points.length < 2 || !ready || !viewport) return;
    const [first, second] = points;
    const midpoint = pointerMidpoint(first, second);
    const rect = viewport.getBoundingClientRect();
    const midpointX = midpoint.x - rect.left - rect.width / 2;
    const midpointY = midpoint.y - rect.top - rect.height / 2;
    pinchStart = {
      distance: Math.max(1, pointerDistance(first, second)),
      scale: zoomScale,
      contentPointX: (midpointX - offsetX) / zoomScale,
      contentPointY: (midpointY - offsetY) / zoomScale,
    };
    pinchInProgress = true;
    panStart = null;
  };

  const continuePinch = () => {
    const points = Array.from(activePointers.values());
    if (points.length < 2 || !pinchStart || !ready || !viewport) return;
    const [first, second] = points;
    const midpoint = pointerMidpoint(first, second);
    const rect = viewport.getBoundingClientRect();
    const midpointX = midpoint.x - rect.left - rect.width / 2;
    const midpointY = midpoint.y - rect.top - rect.height / 2;
    const eff = effDims();
    const next = computePinchTransform({
      startDistance: pinchStart.distance,
      currentDistance: pointerDistance(first, second),
      startScale: pinchStart.scale,
      minScale,
      maxScale,
      contentPointX: pinchStart.contentPointX,
      contentPointY: pinchStart.contentPointY,
      midpointX,
      midpointY,
      effW: eff.width,
      effH: eff.height,
      viewportW: viewport.clientWidth,
      viewportH: viewport.clientHeight,
    });
    zoomScale = next.scale;
    offsetX = next.offsetX;
    offsetY = next.offsetY;
    render();
  };

  closeBtn?.addEventListener("click", close);
  zoomOutBtn?.addEventListener("click", () => zoomFromCenter(1 / 1.25));
  zoomInBtn?.addEventListener("click", () => zoomFromCenter(1.25));
  zoomResetBtn?.addEventListener("click", resetToFit);
  rotateBtn?.addEventListener("click", toggleRotate);

  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener("close", () => {
    clearState();
    lastTrigger?.focus?.({ preventScroll: true });
  });
  dialog.addEventListener("keydown", (event) => {
    if (!dialog.open || !ready) return;
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoomFromCenter(1.25);
    } else if (event.key === "-") {
      event.preventDefault();
      zoomFromCenter(1 / 1.25);
    } else if (event.key === "0") {
      event.preventDefault();
      resetToFit();
    } else if (event.key === "r" || event.key === "R") {
      event.preventDefault();
      toggleRotate();
    }
  });

  if (viewport) {
    const preventDefault = (event) => event.preventDefault();
    viewport.addEventListener("touchmove", preventDefault, { passive: false });
    viewport.addEventListener("gesturestart", preventDefault, { passive: false });
    viewport.addEventListener("gesturechange", preventDefault, { passive: false });
    viewport.addEventListener("gestureend", preventDefault, { passive: false });
    viewport.addEventListener("dragstart", preventDefault);

    viewport.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      event.preventDefault();
      activePointers.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
        target: event.target,
      });
      try {
        viewport.setPointerCapture?.(event.pointerId);
      } catch {}
      if (activePointers.size >= 2) {
        beginPinch();
      } else {
        panStart = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          offsetX,
          offsetY,
        };
      }
    });

    viewport.addEventListener("pointermove", (event) => {
      const pointer = activePointers.get(event.pointerId);
      if (!pointer) return;
      event.preventDefault();
      activePointers.set(event.pointerId, {
        ...pointer,
        x: event.clientX,
        y: event.clientY,
        moved:
          pointer.moved ||
          Math.hypot(
            event.clientX - pointer.startX,
            event.clientY - pointer.startY,
          ) > MOVE_THRESHOLD,
      });
      if (activePointers.size >= 2) {
        continuePinch();
      } else if (panStart && panStart.id === event.pointerId && ready) {
        const eff = effDims();
        const clamped = clampOffsets(
          panStart.offsetX + event.clientX - panStart.x,
          panStart.offsetY + event.clientY - panStart.y,
          eff.width,
          eff.height,
          zoomScale,
          viewport.clientWidth,
          viewport.clientHeight,
        );
        if (clamped.offsetX !== offsetX || clamped.offsetY !== offsetY) {
          offsetX = clamped.offsetX;
          offsetY = clamped.offsetY;
          render();
        }
      }
    });

    const endPointer = (event) => {
      const pointer = activePointers.get(event.pointerId);
      const wasTap = Boolean(pointer && !pointer.moved);
      const startedOnBackdrop =
        pointer?.target === viewport ||
        (pointer?.target instanceof Node && !canvas?.contains(pointer.target));
      activePointers.delete(event.pointerId);
      if (viewport.hasPointerCapture?.(event.pointerId)) {
        try {
          viewport.releasePointerCapture(event.pointerId);
        } catch {}
      }
      if (activePointers.size >= 2) {
        beginPinch();
      } else if (activePointers.size === 1) {
        const [remainingId, remaining] = Array.from(activePointers.entries())[0];
        panStart = {
          id: remainingId,
          x: remaining.x,
          y: remaining.y,
          offsetX,
          offsetY,
        };
        pinchStart = null;
      } else {
        panStart = null;
        pinchStart = null;
        if (wasTap && !pinchInProgress) {
          if (event.type === "pointerup" && startedOnBackdrop) {
            lastTap = null;
            pinchInProgress = false;
            close();
            return;
          }
          const now = performance.now();
          const closeToPrev =
            lastTap &&
            now - lastTap.time < DOUBLE_TAP_MS &&
            Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) <
              DOUBLE_TAP_DISTANCE;
          if (closeToPrev) {
            lastTap = null;
            lastDoubleTapAt = now;
            toggleDoubleZoom(event.clientX, event.clientY);
          } else {
            lastTap = { time: now, x: event.clientX, y: event.clientY };
          }
        } else {
          lastTap = null;
        }
        pinchInProgress = false;
      }
    };

    viewport.addEventListener("pointerup", endPointer);
    viewport.addEventListener("pointercancel", endPointer);

    viewport.addEventListener("dblclick", (event) => {
      if (performance.now() - lastDoubleTapAt < DOUBLE_TAP_MS) return;
      if (
        event.target === viewport ||
        (event.target instanceof Node && !canvas?.contains(event.target))
      ) {
        return;
      }
      toggleDoubleZoom(event.clientX, event.clientY);
    });

    viewport.addEventListener(
      "wheel",
      (event) => {
        if (!ready) return;
        event.preventDefault();
        const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
        zoomAt(event.clientX, event.clientY, zoomScale * factor);
      },
      { passive: false },
    );
  }

  const onResize = () => {
    if (!dialog.open || !ready || !viewport) return;
    if (!viewport.clientWidth || !viewport.clientHeight) return;
    const wasFit = Math.abs(zoomScale - fitScale) < 0.001;
    const previousScale = zoomScale;
    const eff = effDims();
    fitScale = computeFitScale(
      eff.width,
      eff.height,
      viewport.clientWidth,
      viewport.clientHeight,
      FIT_PADDING,
    );
    minScale = fitScale;
    maxScale = Math.max(fitScale * 5, 3.5);
    zoomScale = wasFit ? fitScale : clamp(previousScale, minScale, maxScale);
    const clamped = clampOffsets(
      offsetX,
      offsetY,
      eff.width,
      eff.height,
      zoomScale,
      viewport.clientWidth,
      viewport.clientHeight,
    );
    offsetX = clamped.offsetX;
    offsetY = clamped.offsetY;
    render();
  };

  window.addEventListener("resize", onResize);
  window.addEventListener("orientationchange", onResize);

  return { openVisual, openTable, close };
}

function resolveVisualTitle(el) {
  const fig = el.closest("figure");
  const figCap = fig?.querySelector("figcaption, .figure-caption, .caption");
  if (figCap && cleanText(figCap.textContent)) return cleanText(figCap.textContent);

  const img = el.matches?.("img") ? el : el.querySelector?.("img");
  if (img?.alt && cleanText(img.alt)) return cleanText(img.alt);

  const labelledBy = el.getAttribute?.("aria-labelledby");
  if (labelledBy) {
    const labelText = labelledBy
      .split(/\s+/)
      .map((id) => el.ownerDocument.getElementById(id)?.textContent || "")
      .join(" ");
    if (cleanText(labelText)) return cleanText(labelText);
  }

  const ariaLabel = el.getAttribute?.("aria-label");
  if (ariaLabel && cleanText(ariaLabel)) return cleanText(ariaLabel);

  return "図を拡大";
}

function resolveTableMeta(table) {
  const wrap = table.closest(".table-wrap, figure");
  const capEl =
    table.querySelector("caption") ||
    wrap?.querySelector(".table-caption, figcaption, .caption");
  const title =
    cleanText(capEl?.textContent) ||
    cleanText(table.getAttribute("aria-label")) ||
    "表を拡大";
  const noteEl = wrap?.querySelector(".table-note");
  const note = cleanText(noteEl?.textContent);
  return { title, note };
}

function isTinyIcon(el) {
  const rect = el.getBoundingClientRect();
  if (el.tagName?.toLowerCase() === "svg") {
    const vbW = el.viewBox?.baseVal?.width || 0;
    return vbW > 0 && vbW < 150 && rect.width <= 64 && rect.height <= 48;
  }
  if (el.tagName?.toLowerCase() === "img") {
    const natW = el.naturalWidth || Number(el.getAttribute("width")) || 0;
    return natW > 0 && natW <= 80 && rect.width <= 64 && rect.height <= 48;
  }
  return false;
}

function insertZoomBarForVisual(visual, btn) {
  const bar = visual.ownerDocument.createElement("div");
  bar.className = "media-zoom-bar";
  bar.appendChild(btn);

  const fig = visual.closest("figure");
  if (fig) {
    const figCap = fig.querySelector("figcaption, .figure-caption, .caption");
    if (figCap && figCap.parentElement === fig) {
      figCap.before(bar);
      return;
    }
    fig.appendChild(bar);
    return;
  }

  const scrollWrap = visual.closest(
    ".diagram-scroll, .chart-scroll, .figure-scroll, .fig-scroll, .gantt, .seatmap",
  );
  if (scrollWrap && scrollWrap.parentElement) {
    scrollWrap.after(bar);
    return;
  }

  visual.after(bar);
}

export function wireMediaZoom(doc, viewer) {
  if (!doc?.documentElement || !viewer) return;
  if (doc.documentElement.dataset.mediaZoomWired === "1") return;
  doc.documentElement.dataset.mediaZoomWired = "1";

  const legacyTargets = new Set();

  // 1. Rewire legacy [data-zoom] buttons (e.g., No.001/002 Q4) to the new viewer.
  doc.querySelectorAll("[data-zoom]").forEach((btn) => {
    const source = doc.getElementById(btn.dataset.zoom);
    const visual = source?.matches(".diagram-canvas, svg, img")
      ? source
      : source?.querySelector(".diagram-canvas, svg, img");
    if (!visual) return;
    legacyTargets.add(visual);
    const title = resolveVisualTitle(visual);
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      viewer.openVisual(visual, { title, trigger: btn });
    });
  });

  // 2. Wire all zoomable visuals (.diagram-canvas, <img>, <svg>).
  const candidates = doc.querySelectorAll(".diagram-canvas, img, svg");
  for (const el of candidates) {
    if (el.tagName?.toLowerCase() === "svg" && el.parentElement?.closest("svg")) {
      continue;
    }
    if (el.closest(".gate-legend, .moving-average-braces")) continue;
    if (el.tagName?.toLowerCase() === "img" && el.closest(".diagram-canvas")) {
      continue;
    }
    if (isTinyIcon(el)) continue;

    const title = resolveVisualTitle(el);
    const inChoice = Boolean(el.closest("[data-choice-fields]"));

    if (inChoice) {
      if (el.closest("[data-choice-fields]")?.querySelector("[data-media-zoom-visual]")) {
        continue;
      }
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "media-zoom-btn media-zoom-btn--choice";
      btn.setAttribute("data-media-zoom-visual", "");
      btn.setAttribute(
        "aria-label",
        `${title === "図を拡大" ? "選択肢の図" : title}を拡大表示`,
      );
      btn.textContent = "拡大";
      btn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        viewer.openVisual(el, { title, trigger: btn });
      });
      const fig = el.closest("figure");
      if (fig) fig.appendChild(btn);
      else el.after(btn);
      continue;
    }

    el.setAttribute("data-zoomable-visual", "true");
    el.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.closest(INTERACTIVE_SELECTOR)) {
        return;
      }
      viewer.openVisual(el, { title, trigger: el });
    });

    const hasLegacyBtn =
      legacyTargets.has(el) ||
      Boolean(
        el
          .closest("figure, .figure, .figure-wrap")
          ?.querySelector("[data-zoom]"),
      );
    if (!hasLegacyBtn) {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "media-zoom-btn";
      btn.setAttribute("data-media-zoom-visual", "");
      btn.setAttribute("aria-label", `${title}を拡大表示`);
      btn.textContent = "拡大して見る";
      btn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        viewer.openVisual(el, { title, trigger: btn });
      });
      insertZoomBarForVisual(el, btn);
    }
  }

  // 3. Wire all zoomable tables inside .table-scroll.
  doc.querySelectorAll(".table-scroll").forEach((wrapper) => {
    const table = wrapper.querySelector("table");
    if (!table) return;
    if (
      table.classList.contains("choice-table") ||
      table.closest(".option-matrix, [data-choice-fields]")
    ) {
      return;
    }
    const { title, note } = resolveTableMeta(table);

    wrapper.addEventListener("click", (event) => {
      if (wrapper.dataset.tableFitted !== "true") return;
      if (event.target instanceof Element && event.target.closest(INTERACTIVE_SELECTOR)) {
        return;
      }
      viewer.openTable(table, { title, note, trigger: wrapper });
    });

    if (!wrapper.querySelector("[data-media-zoom-table]")) {
      const bar = doc.createElement("div");
      bar.className = "media-zoom-bar media-zoom-bar--table";
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "media-zoom-btn";
      btn.setAttribute("data-media-zoom-table", "");
      btn.setAttribute("aria-label", `${title}を拡大表示`);
      btn.textContent = "表を拡大して見る";
      btn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        viewer.openTable(table, { title, note, trigger: btn });
      });
      bar.appendChild(btn);
      wrapper.appendChild(bar);
    }
  });
}
