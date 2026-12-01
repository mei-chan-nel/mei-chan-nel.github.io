(function () {
  "use strict";

  const content = document.querySelector("#lecture-content");
  const sections = Array.from(content.querySelectorAll(":scope > section.lecture-section"));
  const sectionNav = document.querySelector("#section-nav");
  const sectionScrollCue = window.StudyAtlasScrollHints?.init(sectionNav, { variant: "section", currentSelector: ".is-active" });

  const escapeHtml = (value) => String(value).replace(/[&<>'"]/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;"
  }[char]));

  const addTermLinks = () => {
    const registry = window.StudyAtlasTermGuides || {};
    const tags = Object.keys(registry);
    if (!tags.length) return;

    const tagsByText = new Map(tags.map((tag) => [tag, tag]));
    // Some tags omit the final long vowel used in the lecture text.
    for (const tag of tags) {
      const spelling = `${tag}ー`;
      if (/[ァ-ヺ]$/u.test(tag) && !tagsByText.has(spelling)) tagsByText.set(spelling, tag);
    }

    const latinWordCharacter = /[A-Za-z0-9_Ａ-Ｚａ-ｚ０-９＿]/u;
    const alternatives = Array.from(tagsByText.keys())
      .sort((left, right) => right.length - left.length)
      .map((text) => {
        const literal = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const start = latinWordCharacter.test(text[0]) ? `(?<!${latinWordCharacter.source})` : "";
        const end = latinWordCharacter.test(text.at(-1)) ? `(?!${latinWordCharacter.source})` : "";
        return `${start}${literal}${end}`;
      });
    const termPattern = new RegExp(alternatives.join("|"), "gu");
    const excluded = "a, button, summary, pre, code, kbd, samp, figure, script, style, [hidden]";

    for (const body of content.querySelectorAll(".section-body")) {
      const visible = [];
      const collapsed = [];
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const parent = node.parentElement;
        if (!node.data.trim() || parent.closest(excluded)) continue;
        (parent.closest("details:not([open])") ? collapsed : visible).push(node);
      }

      const linkedTags = new Set();
      for (const node of [...visible, ...collapsed]) {
        const fragment = document.createDocumentFragment();
        let offset = 0;
        for (const { 0: text, index } of node.data.matchAll(termPattern)) {
          const tag = tagsByText.get(text);
          if (linkedTags.has(tag)) continue;
          linkedTags.add(tag);

          const link = document.createElement("a");
          link.className = "lecture-term-link";
          link.href = registry[tag].url;
          link.target = "_blank";
          link.rel = "noopener";
          link.setAttribute("aria-label", `${text}の用語解説（新しいタブ）`);
          const marker = document.createElement("span");
          marker.className = "lecture-term-link__marker";
          marker.setAttribute("aria-hidden", "true");
          marker.textContent = "➚";
          link.append(text, marker);
          fragment.append(node.data.slice(offset, index), link);
          offset = index + text.length;
        }
        if (offset) {
          fragment.append(node.data.slice(offset));
          node.replaceWith(fragment);
        }
      }
    }
  };
  addTermLinks();

  const animations = Array.from(content.querySelectorAll("video.lecture-animation"));
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const prepareAnimation = (video, includeSources) => {
    if (video.dataset.poster && !video.poster) video.poster = video.dataset.poster;
    if (!includeSources || video.dataset.sourcesReady) return;
    video.querySelectorAll("source[data-src]").forEach((source) => {
      source.src = source.dataset.src;
      source.removeAttribute("data-src");
    });
    video.dataset.sourcesReady = "true";
    video.load();
  };
  const pauseAnimations = () => animations.forEach((video) => video.pause());

  animations.forEach((video) => {
    const figure = video.closest(".raster-figure");
    const caption = figure?.querySelector("figcaption");
    const expandButton = document.createElement("button");
    expandButton.type = "button";
    expandButton.className = "lecture-animation__expand";
    expandButton.textContent = "動画を拡大";
    expandButton.setAttribute("aria-label", `${video.getAttribute("aria-label") || "アニメーション"}を拡大表示`);
    (caption || figure || video.parentElement)?.appendChild(expandButton);
    const loadForUser = () => prepareAnimation(video, true);
    video.addEventListener("pointerdown", loadForUser, { once: true });
    video.addEventListener("focus", loadForUser, { once: true });
    expandButton.addEventListener("click", async () => {
      prepareAnimation(video, true);
      try {
        if (video.requestFullscreen) await video.requestFullscreen();
        else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
      } catch (_error) {
        video.scrollIntoView({ block: "center" });
      }
    });
  });

  if ("IntersectionObserver" in window) {
    const mediaObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        const video = entry.target;
        if (entry.isIntersecting) {
          prepareAnimation(video, !reduceMotion.matches);
          if (!reduceMotion.matches) video.play().catch(() => {});
        } else {
          video.pause();
        }
      });
    }, { rootMargin: "320px 0px", threshold: 0.01 });
    animations.forEach((video) => mediaObserver.observe(video));
  } else {
    animations.forEach((video) => prepareAnimation(video, !reduceMotion.matches));
  }
  reduceMotion.addEventListener?.("change", (event) => {
    if (event.matches) pauseAnimations();
  });

  const rasterFigures = Array.from(content.querySelectorAll(".raster-figure"));
  if (rasterFigures.length) {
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

    rasterFigures.forEach((figure) => {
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
    });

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
  }

  const links = Array.from(sectionNav.querySelectorAll("a"));
  sectionNav.addEventListener("click", (event) => {
    const link = event.target.closest("a");
    if (!link) return;
    event.preventDefault();
    navigateToHash(link.getAttribute("href").slice(1));
  });
  const linkById = new Map(links.map((link) => [link.getAttribute("href").slice(1), link]));
  const fieldLabel = document.querySelector("#hero-title").textContent.trim();
  const sectionTitles = sections.map((section) => section.querySelector(".section-heading h2").textContent.trim());
  const mobilePosition = document.createElement("div");
  mobilePosition.className = "mobile-lecture-position";
  mobilePosition.innerHTML = `
    <button class="mobile-lecture-position__toggle" type="button" aria-expanded="false" aria-controls="mobile-lecture-sections">
      <span class="mobile-lecture-position__field">${escapeHtml(fieldLabel)}</span>
      <span class="mobile-lecture-position__count"></span>
      <strong class="mobile-lecture-position__title"></strong>
      <span aria-hidden="true">⌄</span>
    </button>
    <nav class="mobile-lecture-position__panel" id="mobile-lecture-sections" aria-label="このページの節" hidden>
      ${sections.map((section, index) => `<a href="#${escapeHtml(section.id)}"><span>${index + 1} / ${sections.length}</span>${escapeHtml(sectionTitles[index])}</a>`).join("")}
    </nav>`;
  document.body.appendChild(mobilePosition);
  const mobileToggle = mobilePosition.querySelector(".mobile-lecture-position__toggle");
  const mobilePanel = mobilePosition.querySelector(".mobile-lecture-position__panel");
  const mobileLinks = Array.from(mobilePanel.querySelectorAll("a"));
  const closeMobilePanel = (restoreFocus = false) => {
    mobilePanel.hidden = true;
    mobileToggle.setAttribute("aria-expanded", "false");
    if (restoreFocus) mobileToggle.focus();
  };
  mobileToggle.addEventListener("click", () => {
    const opening = mobilePanel.hidden;
    mobilePanel.hidden = !opening;
    mobileToggle.setAttribute("aria-expanded", String(opening));
    if (opening) (mobilePanel.querySelector("a[aria-current]") || mobileLinks[0])?.focus();
  });
  mobileLinks.forEach((link) => link.addEventListener("click", (event) => {
    event.preventDefault();
    closeMobilePanel();
    navigateToHash(link.getAttribute("href").slice(1));
  }));
  mobilePosition.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || mobilePanel.hidden) return;
    event.preventDefault();
    closeMobilePanel(true);
  });

  const backToTop = document.createElement("button");
  backToTop.type = "button";
  backToTop.className = "lecture-back-to-top";
  backToTop.setAttribute("aria-label", "ページの先頭へ戻る");
  backToTop.textContent = "↑";
  backToTop.addEventListener("click", () => window.scrollTo({ top: 0, behavior: reduceMotion.matches ? "auto" : "smooth" }));
  document.body.appendChild(backToTop);

  let activeId = "";
  const setActiveSection = (section) => {
    if (!section || activeId === section.id) return;
    activeId = section.id;
    const index = sections.indexOf(section);
    links.forEach((link) => link.classList.toggle("is-active", link === linkById.get(section.id)));
    mobileLinks.forEach((link) => {
      const current = link.getAttribute("href") === `#${section.id}`;
      link.classList.toggle("is-active", current);
      if (current) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
    mobilePosition.querySelector(".mobile-lecture-position__count").textContent = `${index + 1} / ${sections.length}`;
    mobilePosition.querySelector(".mobile-lecture-position__title").textContent = sectionTitles[index];
    if (window.matchMedia("(max-width: 680px)").matches) sectionScrollCue?.reveal(linkById.get(section.id));
  };

  if ("IntersectionObserver" in window) {
    const visibleSections = new Map();
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) visibleSections.set(entry.target.id, entry);
        else visibleSections.delete(entry.target.id);
      });
      const readingLine = Math.min(window.innerHeight * 0.34, 300);
      const visible = Array.from(visibleSections.values()).sort((a, b) => (
        Math.abs(a.boundingClientRect.top - readingLine) - Math.abs(b.boundingClientRect.top - readingLine)
      ))[0];
      if (!visible) return;
      setActiveSection(visible.target);
    }, { rootMargin: "-24% 0px -62%", threshold: [0.05, 0.25, 0.5] });
    sections.forEach((section) => observer.observe(section));
  }
  setActiveSection(sections[0]);

  let scrollTicking = false;
  window.addEventListener("scroll", () => {
    if (scrollTicking) return;
    scrollTicking = true;
    window.requestAnimationFrame(() => {
      const readingLine = Math.min(window.innerHeight * 0.34, 300);
      const currentSection = sections.find((section) => {
        const rect = section.getBoundingClientRect();
        return rect.top <= readingLine && rect.bottom >= readingLine;
      }) || [...sections].sort((left, right) => (
        Math.abs(left.getBoundingClientRect().top - readingLine) - Math.abs(right.getBoundingClientRect().top - readingLine)
      ))[0];
      setActiveSection(currentSection);
      backToTop.classList.toggle("is-visible", window.scrollY > 720);
      scrollTicking = false;
    });
  }, { passive: true });

  const decodedHash = () => {
    try {
      return decodeURIComponent(window.location.hash.slice(1));
    } catch (_error) {
      return "";
    }
  };

  const navigateToHash = (id) => {
    window.history.pushState(window.history.state || {}, "", `#${encodeURIComponent(id)}`);
    revealLocationHash();
  };

  const revealLocationHash = () => {
    const section = document.getElementById(decodedHash());
    if (!section?.classList.contains("lecture-section")) return;
    setActiveSection(section);
    section.scrollIntoView({ block: "start", behavior: "auto" });
  };

  window.addEventListener("hashchange", revealLocationHash);
  window.addEventListener("popstate", revealLocationHash);
  if (decodedHash()) {
    window.requestAnimationFrame(revealLocationHash);
    window.setTimeout(() => window.requestAnimationFrame(revealLocationHash), 180);
  }
})();
