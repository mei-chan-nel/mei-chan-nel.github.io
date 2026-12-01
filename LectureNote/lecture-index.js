const anchors = JSON.parse(document.querySelector("#lecture-legacy-anchors").textContent);

function redirectLegacyAnchor() {
  let fragment;
  try {
    fragment = decodeURIComponent(location.hash.slice(1));
  } catch {
    return false;
  }
  if (!Object.hasOwn(anchors, fragment)) return false;
  const target = new URL(`./${anchors[fragment]}.html`, location.href);
  target.search = location.search;
  target.hash = location.hash;
  location.replace(target);
  return true;
}

window.addEventListener("hashchange", redirectLegacyAnchor);
if (!redirectLegacyAnchor()) import("../assets/site-analytics.js?v=2026101201");
