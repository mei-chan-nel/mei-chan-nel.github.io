// One transient marker per changed item. Answering the same question updates
// the same marker; the compact answer string stays in its native store.
export const OWNER = "atlas-transfer:owner",
  LOGIN = "atlas-transfer:login",
  DEVICE = "atlas-transfer:device";
export const stateKey = (uid) => "atlas-transfer:state:" + uid;
const prefix = (uid) => "atlas-transfer:dirty:" + uid + ":";
let device = null;
try {
  device = localStorage.getItem(DEVICE);
} catch {}
export function clearSessionCaches() {
  try {
    for (const key of [
      "info1SimilarChallengeReturn:v1",
      "info1TagChallengeContext:v1",
      "study-atlas:mock-exams:navigation:v1",
    ])
      sessionStorage.removeItem(key);
  } catch {
    /* The browser can disable session storage independently. */
  }
}
export function writable() {
  try {
    const owner = localStorage.getItem(OWNER),
      signedIn = localStorage.getItem(LOGIN);
    return (
      localStorage.getItem(DEVICE) === device &&
      (!signedIn || !owner || signedIn === owner)
    );
  } catch {
    return true;
  }
}
export function mark(group, key, action = "put", extra = {}) {
  try {
    const uid = localStorage.getItem(OWNER);
    if (!uid || !writable()) return;
    const groupPrefix = prefix(uid) + group + ":";
    if (action === "clear") {
      for (const op of pending(localStorage, uid))
        if (op.group === group) localStorage.removeItem(op.name);
    }
    const name = groupPrefix + key;
    const old = localStorage.getItem(name);
    const earlier = old ? JSON.parse(old) : null;
    if (
      group === "pauses" &&
      earlier?.action === "put" &&
      ((action === "delete" && earlier.attempt !== extra.attempt) ||
        (action === "put" && earlier.pausedAt > extra.pausedAt))
    )
      return;
    const info = { action, ...extra };
    if (Object.hasOwn(extra, "base") && old) info.base = earlier.base;
    const raw = JSON.stringify(info);
    if (old !== raw) localStorage.setItem(name, raw);
    window.dispatchEvent(new CustomEvent("atlas:dirty", { detail: group }));
  } catch {
    globalThis.window?.dispatchEvent(new Event("atlas:storage-error"));
  }
}
export function pending(s, uid) {
  const rows = [],
    pre = prefix(uid);
  for (let i = 0; i < s.length; i++) {
    const name = s.key(i);
    if (!name?.startsWith(pre)) continue;
    const tail = name.slice(pre.length),
      n = tail.indexOf(":"),
      raw = s.getItem(name);
    rows.push({
      name,
      group: tail.slice(0, n),
      key: tail.slice(n + 1),
      raw,
      ...JSON.parse(raw),
    });
  }
  return rows;
}
if (typeof window !== "undefined") {
  window.StudyAtlasChanges = {
    mark,
    writable,
    pendingPause(examId) {
      try {
        const uid = localStorage.getItem(OWNER);
        return (
          uid &&
          JSON.parse(localStorage.getItem(prefix(uid) + "pauses:" + examId))
        );
      } catch {
        return null;
      }
    },
  };
  const boot = () => {
    try {
      if (localStorage.getItem(LOGIN))
        import("./session.mjs").then((m) => m.start()).catch(() => {});
    } catch {}
  };
  window.addEventListener("storage", (e) => {
    if (e.key === LOGIN && e.newValue) boot();
    if (e.key === DEVICE && !writable()) {
      clearSessionCaches();
      location.reload();
    }
  });
  boot();
}
