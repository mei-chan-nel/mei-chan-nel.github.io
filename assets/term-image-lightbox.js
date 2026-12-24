const MOBILE_QUERY = "(max-width: 767px), (hover: none) and (pointer: coarse) and (max-width: 1024px)";
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_DISTANCE = 36;
const MOVE_THRESHOLD = 10;

let installed = false;

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

export function computeFitScale(natWidth, natHeight, viewportWidth, viewportHeight, padding = 8) {
  const usableWidth = Math.max(1, viewportWidth - padding * 2);
  const usableHeight = Math.max(1, viewportHeight - padding * 2);
  return Math.min(usableWidth / natWidth, usableHeight / natHeight);
}

export function clampOffsets(offsetX, offsetY, natWidth, natHeight, scale, viewportWidth, viewportHeight) {
  const maxX = Math.max(0, (natWidth * scale - viewportWidth) / 2);
  const maxY = Math.max(0, (natHeight * scale - viewportHeight) / 2);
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
  natWidth,
  natHeight,
  viewportWidth,
  viewportHeight,
}) {
  const nextScale = clamp(targetScale, minScale, maxScale);
  const imagePointX = (pointerX - offsetX) / currentScale;
  const imagePointY = (pointerY - offsetY) / currentScale;
  const clamped = clampOffsets(
    pointerX - imagePointX * nextScale,
    pointerY - imagePointY * nextScale,
    natWidth,
    natHeight,
    nextScale,
    viewportWidth,
    viewportHeight,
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
  imagePointX,
  imagePointY,
  midpointX,
  midpointY,
  natWidth,
  natHeight,
  viewportWidth,
  viewportHeight,
}) {
  const safeStartDistance = Math.max(1, startDistance);
  const nextScale = clamp(startScale * currentDistance / safeStartDistance, minScale, maxScale);
  const clamped = clampOffsets(
    midpointX - imagePointX * nextScale,
    midpointY - imagePointY * nextScale,
    natWidth,
    natHeight,
    nextScale,
    viewportWidth,
    viewportHeight,
  );
  return {
    scale: nextScale,
    offsetX: clamped.offsetX,
    offsetY: clamped.offsetY,
  };
}

function pointerDistance(first, second) {
  return Math.hypot(second.x - first.x, second.y - first.y);
}

function pointerMidpoint(first, second) {
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
}

function createLightbox() {
  const lightbox = document.createElement("dialog");
  lightbox.className = "term-image-lightbox";
  lightbox.setAttribute("aria-label", "画像を拡大表示");
  lightbox.innerHTML = `<div class="term-image-lightbox__viewport">
  <div class="term-image-lightbox__canvas">
    <img class="term-image-lightbox__image" alt="" draggable="false" />
  </div>
</div>
<button class="term-image-lightbox__close" type="button" aria-label="閉じる">×</button>`;
  document.body.appendChild(lightbox);

  const viewport = lightbox.querySelector(".term-image-lightbox__viewport");
  const canvas = lightbox.querySelector(".term-image-lightbox__canvas");
  const lightboxImage = lightbox.querySelector(".term-image-lightbox__image");
  const closeButton = lightbox.querySelector(".term-image-lightbox__close");

  let sourceImg = null;
  let natWidth = 0;
  let natHeight = 0;
  let fitScale = 1;
  let zoomScale = 1;
  let offsetX = 0;
  let offsetY = 0;
  let imageReady = false;
  let panStart = null;
  let pinchStart = null;
  let pinchInProgress = false;
  let lastTap = null;
  const activePointers = new Map();
  let lastTrigger = null;

  const minScale = () => fitScale;
  const maxScale = () => Math.max(fitScale * 5, 4);

  const resolveIntrinsicSize = () => {
    const w = lightboxImage.naturalWidth || Number(sourceImg?.getAttribute("width")) || sourceImg?.clientWidth || 0;
    const h = lightboxImage.naturalHeight || Number(sourceImg?.getAttribute("height")) || sourceImg?.clientHeight || 0;
    return { w, h };
  };

  const renderImage = () => {
    if (!imageReady) return;
    canvas.style.width = `${natWidth * zoomScale}px`;
    canvas.style.height = `${natHeight * zoomScale}px`;
    canvas.style.left = `calc(50% + ${offsetX}px)`;
    canvas.style.top = `calc(50% + ${offsetY}px)`;
  };

  const fitImage = () => {
    const { w, h } = resolveIntrinsicSize();
    if (!w || !h || !viewport.clientWidth || !viewport.clientHeight) return;
    natWidth = w;
    natHeight = h;
    fitScale = computeFitScale(natWidth, natHeight, viewport.clientWidth, viewport.clientHeight, 8);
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

  const zoomAt = (clientX, clientY, targetScale) => {
    if (!imageReady) return;
    const rect = viewport.getBoundingClientRect();
    const pointerX = clientX - rect.left - rect.width / 2;
    const pointerY = clientY - rect.top - rect.height / 2;
    const next = computeZoomAt({
      pointerX,
      pointerY,
      currentScale: zoomScale,
      targetScale,
      minScale: minScale(),
      maxScale: maxScale(),
      offsetX,
      offsetY,
      natWidth,
      natHeight,
      viewportWidth: viewport.clientWidth,
      viewportHeight: viewport.clientHeight,
    });
    zoomScale = next.scale;
    offsetX = next.offsetX;
    offsetY = next.offsetY;
    renderImage();
  };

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
      imagePointY: (midpointY - offsetY) / zoomScale,
    };
    pinchInProgress = true;
    panStart = null;
  };

  const continuePinch = () => {
    const points = Array.from(activePointers.values());
    if (points.length < 2 || !pinchStart || !imageReady) return;
    const [first, second] = points;
    const midpoint = pointerMidpoint(first, second);
    const rect = viewport.getBoundingClientRect();
    const midpointX = midpoint.x - rect.left - rect.width / 2;
    const midpointY = midpoint.y - rect.top - rect.height / 2;
    const next = computePinchTransform({
      startDistance: pinchStart.distance,
      currentDistance: pointerDistance(first, second),
      startScale: pinchStart.scale,
      minScale: minScale(),
      maxScale: maxScale(),
      imagePointX: pinchStart.imagePointX,
      imagePointY: pinchStart.imagePointY,
      midpointX,
      midpointY,
      natWidth,
      natHeight,
      viewportWidth: viewport.clientWidth,
      viewportHeight: viewport.clientHeight,
    });
    zoomScale = next.scale;
    offsetX = next.offsetX;
    offsetY = next.offsetY;
    renderImage();
  };

  const toggleDoubleZoom = (clientX, clientY) => {
    if (!imageReady) return;
    if (zoomScale > fitScale + 0.001) {
      resetImageView();
      return;
    }
    zoomAt(clientX, clientY, Math.min(maxScale(), fitScale * 2.2));
  };

  const clearState = () => {
    activePointers.clear();
    panStart = null;
    pinchStart = null;
    pinchInProgress = false;
    lastTap = null;
    imageReady = false;
    sourceImg = null;
    lightboxImage.removeAttribute("src");
    lightboxImage.classList.remove("is-ready");
  };

  const closeLightbox = () => {
    if (typeof lightbox.close === "function" && lightbox.open) {
      lightbox.close();
    } else {
      lightbox.removeAttribute("open");
      clearState();
      lastTrigger?.focus?.();
    }
  };

  const openLightbox = (img, trigger) => {
    sourceImg = img;
    lastTrigger = trigger || img;
    imageReady = false;
    panStart = null;
    pinchStart = null;
    pinchInProgress = false;
    lastTap = null;
    activePointers.clear();
    lightboxImage.classList.remove("is-ready");
    lightboxImage.alt = img.alt || "";
    lightboxImage.src = img.currentSrc || img.src;
    if (typeof lightbox.showModal === "function") {
      lightbox.showModal();
    } else {
      lightbox.setAttribute("open", "");
    }
    if (lightboxImage.complete) {
      window.requestAnimationFrame(fitImage);
    }
    closeButton.focus({ preventScroll: true });
  };

  lightboxImage.addEventListener("load", fitImage);
  closeButton.addEventListener("click", closeLightbox);
  lightbox.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeLightbox();
  });
  lightbox.addEventListener("close", () => {
    clearState();
    lastTrigger?.focus?.();
  });

  // Prevent Safari default page pinch-zoom while interacting inside the lightbox.
  const preventDefault = (event) => event.preventDefault();
  viewport.addEventListener("touchmove", preventDefault, { passive: false });
  viewport.addEventListener("gesturestart", preventDefault, { passive: false });
  viewport.addEventListener("gesturechange", preventDefault, { passive: false });
  viewport.addEventListener("gestureend", preventDefault, { passive: false });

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
    } catch { /* Pointer capture may fail on synthetic or canceled pointers. */ }
    if (activePointers.size >= 2) {
      beginPinch();
    } else {
      panStart = { id: event.pointerId, x: event.clientX, y: event.clientY, offsetX, offsetY };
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
      moved: pointer.moved || Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) > MOVE_THRESHOLD,
    });
    if (activePointers.size >= 2) {
      continuePinch();
    } else if (panStart && panStart.id === event.pointerId && imageReady && zoomScale > fitScale + 0.001) {
      const clamped = clampOffsets(
        panStart.offsetX + event.clientX - panStart.x,
        panStart.offsetY + event.clientY - panStart.y,
        natWidth,
        natHeight,
        zoomScale,
        viewport.clientWidth,
        viewport.clientHeight,
      );
      offsetX = clamped.offsetX;
      offsetY = clamped.offsetY;
      renderImage();
    }
  });

  const endPointer = (event) => {
    const pointer = activePointers.get(event.pointerId);
    const wasTap = Boolean(pointer && !pointer.moved);
    const startedOnBackdrop = pointer?.target === viewport;
    activePointers.delete(event.pointerId);
    if (viewport.hasPointerCapture?.(event.pointerId)) {
      try {
        viewport.releasePointerCapture(event.pointerId);
      } catch { /* Ignore already-released pointers. */ }
    }
    if (activePointers.size >= 2) {
      beginPinch();
    } else if (activePointers.size === 1) {
      const [remainingId, remaining] = Array.from(activePointers.entries())[0];
      panStart = { id: remainingId, x: remaining.x, y: remaining.y, offsetX, offsetY };
      pinchStart = null;
    } else {
      panStart = null;
      pinchStart = null;
      if (wasTap && !pinchInProgress) {
        if (startedOnBackdrop) {
          lastTap = null;
          pinchInProgress = false;
          closeLightbox();
          return;
        }
        const now = performance.now();
        const closeToPrevious = lastTap
          && now - lastTap.time < DOUBLE_TAP_MS
          && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < DOUBLE_TAP_DISTANCE;
        if (closeToPrevious) {
          lastTap = null;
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
  viewport.addEventListener("dragstart", preventDefault);

  const onResize = () => {
    if (!lightbox.open || !imageReady) return;
    if (!viewport.clientWidth || !viewport.clientHeight) return;
    const wasFit = Math.abs(zoomScale - fitScale) < 0.001;
    const previousScale = zoomScale;
    fitScale = computeFitScale(natWidth, natHeight, viewport.clientWidth, viewport.clientHeight, 8);
    zoomScale = wasFit ? fitScale : clamp(previousScale, minScale(), maxScale());
    const clamped = clampOffsets(
      offsetX,
      offsetY,
      natWidth,
      natHeight,
      zoomScale,
      viewport.clientWidth,
      viewport.clientHeight,
    );
    offsetX = clamped.offsetX;
    offsetY = clamped.offsetY;
    renderImage();
  };

  window.addEventListener("resize", onResize);
  window.addEventListener("orientationchange", onResize);

  return { open: openLightbox };
}

export function installTermImageLightbox() {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (installed || document.documentElement.dataset.termImageLightbox === "1") return;
  installed = true;
  document.documentElement.dataset.termImageLightbox = "1";

  let lightbox = null;

  document.addEventListener("click", (event) => {
    if (!window.matchMedia(MOBILE_QUERY).matches) return;
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const link = target.closest("[data-term-article] .term-copy .term-note-figure a");
    const img = target.closest("[data-term-article] .term-copy img") || link?.querySelector("img");
    if (!img) return;
    event.preventDefault();
    lightbox ??= createLightbox();
    lightbox.open(img, link || img);
  });
}
