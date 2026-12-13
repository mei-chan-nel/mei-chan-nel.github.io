// Lab pages keep their static navigation and independent canvas layout.
import "../assets/transfer/changes.mjs";
import { bindHeaderScroll, mountCompactNav } from "../assets/atlas-compact-nav.mjs";

const reader = window.frameElement?.matches("iframe[data-reader-lab-frame]") && window.frameElement;
if (reader) {
  // Module scripts have run by DOMContentLoaded, even if advertising is slow.
  document.addEventListener("DOMContentLoaded", () => {
    reader.dispatchEvent(new Event("atlas:reader-ready"));
  }, { once: true });
} else {
  setupNavigation();
}

function setupNavigation() {
  const header = document.querySelector(".site-header");
  mountCompactNav(header);
  const offset = () =>
    document.documentElement.style.setProperty(
      "--lab-header-offset",
      `${header?.classList.contains("is-header-hidden") ? 0 : (header?.getBoundingClientRect().height ?? 0)}px`,
    );
  if (header) new ResizeObserver(offset).observe(header);
  offset();
  const nav = header?.querySelector(".global-nav");
  if (nav) {
    const wrapper = document.createElement("div");
    wrapper.className = "horizontal-scroll-cue horizontal-scroll-cue--global";
    nav.before(wrapper);
    wrapper.append(nav);
    for (const side of ["left", "right"]) {
      const cue = document.createElement("span");
      cue.className = `horizontal-scroll-cue__edge horizontal-scroll-cue__edge--${side}`;
      cue.setAttribute("aria-hidden", "true");
      wrapper.append(cue);
    }
    const update = () => {
      wrapper.classList.toggle(
        "has-overflow",
        nav.scrollWidth > nav.clientWidth + 2,
      );
      wrapper.classList.toggle("is-at-start", nav.scrollLeft <= 2);
      wrapper.classList.toggle(
        "is-at-end",
        nav.scrollLeft + nav.clientWidth >= nav.scrollWidth - 2,
      );
    };
    nav.addEventListener("scroll", update, { passive: true });
    nav.addEventListener("focusin", (event) => {
      const item = event.target;
      if (item instanceof HTMLElement)
        item.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    new ResizeObserver(update).observe(nav);
    update();
  }
  bindHeaderScroll(header, { onVisibilityChange: offset });
}
