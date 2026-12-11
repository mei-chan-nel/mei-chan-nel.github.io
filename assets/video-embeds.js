(() => {
  "use strict";

  if (window.__studyAtlasVideoEmbedsBound) return;
  window.__studyAtlasVideoEmbedsBound = true;

  function createVideoFrame(frame) {
    const videoId = frame.dataset.videoId;
    if (!videoId) return;
    const iframe = document.createElement("iframe");
    iframe.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}`;
    iframe.title = frame.dataset.videoTitle || "解説動画";
    iframe.loading = "lazy";
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
    iframe.allowFullscreen = true;
    frame.replaceChildren(iframe);
    frame.dataset.loaded = "true";
  }

  function syncAnswerVideos(panel) {
    if (!panel || !panel.matches?.("details.video-answer-panel")) return;
    const container = panel.querySelector(".video-answer-videos");
    if (!container) return;
    const frames = panel.querySelectorAll(".video-frame[data-video-id]");
    if (panel.open) {
      container.hidden = false;
      for (const frame of frames) {
        frame.hidden = false;
        if (frame.dataset.loaded !== "true") {
          createVideoFrame(frame);
        }
      }
      return;
    }

    for (const frame of frames) {
      frame.replaceChildren();
      delete frame.dataset.loaded;
      frame.hidden = true;
    }
    container.hidden = true;
  }

  function syncAllOpen(root = document) {
    root.querySelectorAll("details.video-answer-panel[open]").forEach(syncAnswerVideos);
  }

  window.StudyAtlasSyncAnswerVideos = syncAllOpen;

  document.addEventListener("toggle", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLDetailsElement)) return;
    if (!target.classList.contains("video-answer-panel")) return;
    syncAnswerVideos(target);
  }, true);

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => syncAllOpen(), { once: true });
  } else {
    syncAllOpen();
  }
})();
