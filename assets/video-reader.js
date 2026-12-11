import "./term-state.js?v=2026120204";
import { startAtlasReading } from "./atlas-reader.js?v=2026121103";

const element = document.querySelector("[data-video-article]");
if (element) {
  startAtlasReading({ type: "video", element })
    .catch((error) => console.warn("解説動画の連続表示を開始できませんでした。", error));
}
