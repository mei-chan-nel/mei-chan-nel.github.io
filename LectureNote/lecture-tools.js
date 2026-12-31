export function addTermLinks(section, registry) {
  const emphasis = ".lecture-emphasis, strong, b";
  const excluded = "a, button, summary, .deep-dive-title, pre, code, kbd, samp, script, style, [hidden]";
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
    const primary = !term.closest("details:not([open]), .deep-dive");
    // Prefer the guide's own term, then main prose over collapsed details or deep-dive columns.
    const priority = Number(exactMatch) * 2 + Number(primary);
    if (!guides.has(url) || priority > guides.get(url).priority) {
      guides.set(url, { term, text, tag, priority });
    }
  }

  for (const [url, { term, text, tag }] of guides) {
    const link = document.createElement("a");
    link.className = "lecture-term-link";
    link.href = url;
    link.dataset.lectureTermTag = tag;
    const description = text === tag ? "用語解説" : `関連する用語解説「${tag}」`;
    link.setAttribute("aria-label", `${text}（${description}）`);

    link.append(...term.childNodes);
    term.append(link);
  }
}

export function createLectureTools() {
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
  const onMotionChange = (event) => {
    if (event.matches) pauseAnimations();
  };
  reduceMotion.addEventListener?.("change", onMotionChange);
  let mountFigure;
  let programRunner;
  return {
    mount(element) {
      element.querySelectorAll("video.lecture-animation").forEach(mountAnimation);
      element.querySelectorAll(".raster-figure:has(img):not(:has(video))").forEach((figure) => {
        mountFigure ??= createFigureLightbox();
        mountFigure(figure);
      });
      element.querySelectorAll("[data-program-run]").forEach((link) => {
        programRunner ??= createProgramTraceDialog();
        programRunner.bind(link);
      });
      if (window.StudyAtlasScrollHints?.init) {
        element.querySelectorAll(".table-wrap, .formula").forEach((node) => {
          window.StudyAtlasScrollHints.init(node, { variant: "content" });
        });
        element.querySelectorAll(".code-block").forEach((node) => {
          window.StudyAtlasScrollHints.init(node, { variant: "code" });
        });
      }
    },
    unmount(element) {
      element.querySelectorAll("video.lecture-animation").forEach((video) => {
        mediaObserver?.unobserve(video);
        video.pause();
        animations.delete(video);
      });
    },
    dispose() {
      reduceMotion.removeEventListener?.("change", onMotionChange);
      mediaObserver?.disconnect();
      pauseAnimations();
      animations.clear();
      programRunner?.dispose();
    },
  };


}

function createFigureLightbox() {
  const lightbox = document.createElement("dialog");
  lightbox.className = "figure-lightbox";
  lightbox.setAttribute("aria-label", "図版を拡大表示。マウスホイールまたはピンチ操作で拡大縮小できます");
  lightbox.innerHTML = `
    <div class="figure-lightbox__inner">
      <div class="figure-lightbox__toolbar">
        <div class="figure-lightbox__zoom-controls" role="group" aria-label="表示倍率の操作">
          <button class="figure-lightbox__zoom-out" type="button" aria-label="縮小">−</button>
          <span class="figure-lightbox__zoom-level" aria-live="polite">100%</span>
          <button class="figure-lightbox__zoom-in" type="button" aria-label="拡大">+</button>
          <button class="figure-lightbox__zoom-reset" type="button">リセット</button>
        </div>
        <button class="figure-lightbox__close" type="button">閉じる</button>
      </div>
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
  const zoomOutButton = lightbox.querySelector(".figure-lightbox__zoom-out");
  const zoomLevel = lightbox.querySelector(".figure-lightbox__zoom-level");
  const zoomInButton = lightbox.querySelector(".figure-lightbox__zoom-in");
  const zoomResetButton = lightbox.querySelector(".figure-lightbox__zoom-reset");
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
    const ratio = fitScale > 0 ? Math.round((zoomScale / fitScale) * 100) : 100;
    zoomLevel.textContent = `${ratio}%`;
    const atMin = zoomScale <= minZoom() + 0.001;
    const atMax = zoomScale >= maxZoom() - 0.001;
    zoomOutButton.disabled = atMin;
    zoomInButton.disabled = atMax;
    zoomResetButton.disabled = atMin && Math.abs(offsetX) < 1 && Math.abs(offsetY) < 1;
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

  const zoomFromCenter = (factor) => {
    const rect = viewport.getBoundingClientRect();
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, zoomScale * factor);
  };
  zoomOutButton.addEventListener("click", () => zoomFromCenter(1 / 1.25));
  zoomInButton.addEventListener("click", () => zoomFromCenter(1.25));
  zoomResetButton.addEventListener("click", resetImageView);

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
    zoomLevel.textContent = "100%";
    zoomOutButton.disabled = true;
    zoomInButton.disabled = true;
    zoomResetButton.disabled = true;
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

function createProgramTraceDialog() {
  const dialog = document.createElement("dialog");
  dialog.className = "lecture-trace-dialog";
  dialog.setAttribute("aria-labelledby", "lecture-trace-dialog-title");
  dialog.innerHTML = `
    <div class="lecture-trace-dialog__header">
      <h2 id="lecture-trace-dialog-title" class="lecture-trace-dialog__title"></h2>
      <div class="lecture-trace-dialog__actions">
        <a class="lecture-trace-dialog__edit" href="../program-trace/studio/" target="_top">Studioで編集 <span aria-hidden="true">↗</span></a>
        <button class="lecture-trace-dialog__close" type="button" aria-label="閉じる">× 閉じる</button>
      </div>
    </div>
    <div class="lecture-trace-dialog__body">
      <p class="lecture-trace-dialog__loading" role="status">実行画面を読み込んでいます…</p>
      <iframe class="lecture-trace-dialog__frame" title="プログラムトレース実行画面"></iframe>
    </div>`;
  document.body.appendChild(dialog);

  const titleNode = dialog.querySelector(".lecture-trace-dialog__title");
  const editLink = dialog.querySelector(".lecture-trace-dialog__edit");
  const closeButton = dialog.querySelector(".lecture-trace-dialog__close");
  const loading = dialog.querySelector(".lecture-trace-dialog__loading");
  const frame = dialog.querySelector(".lecture-trace-dialog__frame");

  let lastTrigger = null;
  let loadFallbackTimer = null;

  function clearLoadingTimer() {
    if (loadFallbackTimer !== null) {
      window.clearTimeout(loadFallbackTimer);
      loadFallbackTimer = null;
    }
  }

  function closeDialog() {
    clearLoadingTimer();
    if (frame.getAttribute("src") !== "about:blank") frame.src = "about:blank";
    loading.hidden = false;
    if (dialog.open) dialog.close();
  }

  function openDialog(link) {
    const rawUrl = new URL(link.href, location.href);
    const embedUrl = new URL(rawUrl.href);
    embedUrl.searchParams.set("embed", "1");
    const editUrl = new URL(rawUrl.href);
    editUrl.searchParams.set("edit", "1");

    const title =
      link.dataset.programTitle ||
      link.closest(".lecture-program")?.querySelector(".lecture-program__title")?.textContent?.trim() ||
      "プログラムを実行";

    clearLoadingTimer();
    loading.hidden = false;
    titleNode.textContent = title;
    editLink.href = editUrl.href;
    frame.src = embedUrl.href;
    lastTrigger = link;
    if (!dialog.open) dialog.showModal();
  }

  function onMessage(event) {
    if (event.origin !== location.origin || event.source !== frame.contentWindow || !dialog.open) return;
    if (event.data?.type === "study-atlas-embed-ready") {
      clearLoadingTimer();
      loading.hidden = true;
    } else if (event.data?.type === "study-atlas-close-embed") {
      closeDialog();
    }
  }

  window.addEventListener("message", onMessage);

  frame.addEventListener("load", () => {
    if (!dialog.open || frame.getAttribute("src") === "about:blank") return;
    clearLoadingTimer();
    loadFallbackTimer = window.setTimeout(() => {
      loading.hidden = true;
    }, 600);
  });

  closeButton.addEventListener("click", closeDialog);
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) closeDialog();
  });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeDialog();
  });
  dialog.addEventListener("close", () => {
    clearLoadingTimer();
    if (frame.getAttribute("src") !== "about:blank") frame.src = "about:blank";
    loading.hidden = false;
    lastTrigger?.focus({ preventScroll: true });
  });

  return {
    bind(link) {
      if (link.dataset.traceBound) return;
      link.dataset.traceBound = "1";
      link.addEventListener("click", (event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        openDialog(link);
      });
    },
    dispose() {
      closeDialog();
      window.removeEventListener("message", onMessage);
      dialog.remove();
    },
  };
}
