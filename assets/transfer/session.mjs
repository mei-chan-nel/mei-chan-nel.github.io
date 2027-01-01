import { firebase } from "./firebase.mjs";
import { Cloud, Conflict } from "./cloud.mjs";
import {
  OWNER,
  LOGIN,
  DEVICE,
  pending,
  stateKey,
  clearSessionCaches,
} from "./changes.mjs";
import { synchronize, state } from "./sync.mjs";
import { GROUPS, INTERVAL, RECHECK, groupsFor } from "./model.mjs";
import { clearDevice } from "./local.mjs";

const manager = location.pathname.includes("/data-sync/"),
  scope = groupsFor(location.pathname);
const listeners = new Set();
let services,
  loading,
  user,
  serial = 0,
  scheduled,
  retry,
  failures = 0,
  hiddenAt = 0,
  busy = 0;
let view = { status: "loading", user: null, last: 0 };
function show(update) {
  view = { ...view, ...update, user };
  if (user && user.uid !== localStorage.getItem(OWNER)) view.status = "foreign";
  for (const fn of listeners) fn(view);
}
export function subscribe(fn) {
  listeners.add(fn);
  fn(view);
  return () => listeners.delete(fn);
}
function message(e) {
  if (e instanceof Conflict)
    return "別の端末で更新されました。「今すぐ同期する」で最新の内容を確認してください。";
  if (e?.code === "permission-denied")
    return "アクセスを確認できません。ログイン状態とFirestoreの設定を確認してください。";
  return /^[ぁ-龯「]/u.test(e?.message)
    ? e.message
    : "通信を完了できませんでした。端末の記録は残っています。";
}
function lock(fn) {
  if (!navigator.locks)
    throw Error("データ同期にはHTTPSとWeb Locks対応のブラウザが必要です。");
  return navigator.locks.request("study-atlas-transfer", fn);
}
function context() {
  const uid = user?.uid,
    generation = serial;
  function guard() {
    if (
      !uid ||
      serial !== generation ||
      services.auth.currentUser?.uid !== uid ||
      localStorage.getItem(OWNER) !== uid ||
      localStorage.getItem(LOGIN) !== uid
    )
      throw Error("アカウントが切り替わりました。");
  }
  guard();
  return {
    uid,
    guard,
    storage: localStorage,
    cloud: new Cloud(services.api, services.db, uid, guard),
  };
}
export function start() {
  return (loading ||= firebase()
    .then((s) => {
      services = s;
      services.authApi.onAuthStateChanged(
        s.auth,
        (u) => {
          serial++;
          clearTimeout(scheduled);
          clearTimeout(retry);
          failures = 0;
          user = u;
          if (!u) {
            localStorage.removeItem(LOGIN);
            show({ status: "guest", message: "", last: 0 });
            return;
          }
          const owner = localStorage.getItem(OWNER);
          if (!owner) localStorage.setItem(OWNER, u.uid);
          const justLoggedIn = localStorage.getItem(LOGIN) !== u.uid;
          localStorage.setItem(LOGIN, u.uid);
          if (owner && owner !== u.uid) {
            show({ status: "foreign", message: "", last: 0 });
            return;
          }
          show({
            status: "working",
            message: "",
            last: state(localStorage, u.uid).last,
          });
          sync({ force: justLoggedIn }).catch(() => {});
        },
        () =>
          show({ status: "error", message: "ログイン状態を確認できません。" }),
      );
    })
    .catch((e) => {
      loading = null;
      show(
        navigator.onLine
          ? {
              status: "error",
              message:
                "Googleログインに接続できません。通信を確認してもう一度お試しください。",
            }
          : {
              status: "offline",
              message:
                "オフラインです。学習記録はこの端末で引き続き利用できます。",
            },
      );
      throw e;
    }));
}
export async function login() {
  await start();
  const provider = new services.authApi.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return services.authApi.signInWithPopup(services.auth, provider);
}
export async function sync(options = {}) {
  if (!user || user.uid !== localStorage.getItem(OWNER)) return view;
  const ctx = context(),
    token = serial;
  busy++;
  show({ status: "working", message: "" });
  try {
    return await lock(async () => {
      ctx.guard();
      const result = await synchronize(
        ctx,
        options.all ? GROUPS : options.groups || scope,
        { ...options, manager },
      );
      ctx.guard();
      failures = 0;
      show(result);
      return result;
    });
  } catch (e) {
    if (serial === token) {
      show({
        status: navigator.onLine ? "error" : "offline",
        message: message(e),
      });
      if (!options.choice && navigator.onLine && failures < 4) {
        clearTimeout(retry);
        retry = setTimeout(
          () => {
            if (!document.hidden) sync({ force: true }).catch(() => {});
          },
          5000 * 2 ** failures++,
        );
      }
    }
    throw e;
  } finally {
    busy--;
  }
}
function schedule(force = false) {
  if (!user || user.uid !== localStorage.getItem(OWNER)) return;
  clearTimeout(scheduled);
  scheduled = setTimeout(() => sync({ force }).catch(() => {}), 180);
}
window.addEventListener("atlas:dirty", (e) => {
  if (!user || user.uid !== localStorage.getItem(OWNER)) return;
  if (!["choice", "initial", "reset"].includes(view.status))
    show({ status: navigator.onLine ? "pending" : "offline" });
  if (!["learning", "saved", "days", "choices"].includes(e.detail)) schedule();
});
window.addEventListener("atlas:flush", () => schedule());
window.addEventListener("atlas:scope", (e) => {
  if (user) sync({ groups: e.detail }).catch(() => {});
});
window.addEventListener("atlas:storage-error", () =>
  show({
    status: "error",
    message:
      "未同期の変更情報を保存できません。ブラウザの空き容量を確認してください。",
  }),
);
window.addEventListener("online", () => {
  failures = 0;
  if (!services) start().catch(() => {});
  else schedule(true);
});
window.addEventListener("offline", () => {
  if (user) show({ status: "offline" });
});
window.addEventListener("pagehide", () => {
  if (user && !busy) sync().catch(() => {});
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) schedule();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    hiddenAt = Date.now();
    if (scope.includes("saved")) schedule();
  } else if (hiddenAt && Date.now() - hiddenAt >= RECHECK) schedule(true);
});
if (scope.includes("saved") && !manager)
  setInterval(() => {
    if (
      user &&
      !busy &&
      !document.hidden &&
      pending(localStorage, user.uid).length
    )
      schedule();
  }, INTERVAL);
window.addEventListener("storage", (e) => {
  if (!manager || !user || busy || user.uid !== localStorage.getItem(OWNER))
    return;
  if (e.key === stateKey(user.uid) && e.newValue) {
    const p = state(localStorage, user.uid);
    if (p.blocked) show({ status: "reset", last: p.last });
    else if (p.ready && !p.receipt)
      show({
        status: pending(localStorage, user.uid).length ? "pending" : "synced",
        last: p.last,
      });
  } else if (
    view.status === "synced" &&
    e.key?.startsWith("atlas-transfer:dirty:" + user.uid + ":") &&
    e.newValue
  ) {
    show({ status: navigator.onLine ? "pending" : "offline" });
  }
});
function forget(uid) {
  if (localStorage.getItem(OWNER) !== uid) return;
  localStorage.setItem(DEVICE, crypto.randomUUID());
  clearSessionCaches();
  clearDevice(localStorage, uid);
  localStorage.removeItem(OWNER);
  localStorage.removeItem(LOGIN);
}
export async function logout(erase, confirmLoss = false) {
  const uid = user?.uid,
    owned = uid && uid === localStorage.getItem(OWNER);
  if (owned && !confirmLoss) {
    let done = false;
    try {
      done = (await sync({ all: true, force: true })).status === "synced";
    } catch {}
    if (!done) return { unconfirmed: true };
  }
  return lock(async () => {
    if (services.auth.currentUser?.uid !== uid)
      throw Error("ログイン状態が変わりました。");
    if (owned && erase && !confirmLoss && pending(localStorage, uid).length)
      return { unconfirmed: true };
    await services.authApi.signOut(services.auth);
    if (owned && erase) forget(uid);
    return {};
  });
}
export async function switchAccount() {
  const uid = user?.uid,
    previous = localStorage.getItem(OWNER);
  return lock(async () => {
    if (
      !uid ||
      !previous ||
      previous === uid ||
      services.auth.currentUser?.uid !== uid ||
      localStorage.getItem(OWNER) !== previous
    )
      throw Error("ログイン状態が変わりました。");
    forget(previous);
    localStorage.setItem(OWNER, uid);
    localStorage.setItem(LOGIN, uid);
    location.reload();
  });
}
export async function eraseCloud(eraseDevice) {
  const ctx = context();
  await services.authApi.reauthenticateWithPopup(
    user,
    new services.authApi.GoogleAuthProvider(),
  );
  return lock(async () => {
    ctx.guard();
    show({ status: "working", message: "" });
    const p = state(localStorage, ctx.uid);
    p.blocked = true;
    p.ready = false;
    delete p.receipt;
    localStorage.setItem(stateKey(ctx.uid), JSON.stringify(p));
    try {
      await ctx.cloud.erase(true);
      ctx.guard();
      await services.authApi.deleteUser(services.auth.currentUser);
      if (eraseDevice) {
        forget(ctx.uid);
      } else {
        // Keep the native learning data and drafts, but detach the deleted
        // Firebase account so a future login starts with a clean sync state.
        for (const op of pending(localStorage, ctx.uid))
          localStorage.removeItem(op.name);
        localStorage.removeItem(stateKey(ctx.uid));
        if (localStorage.getItem(OWNER) === ctx.uid)
          localStorage.removeItem(OWNER);
        if (localStorage.getItem(LOGIN) === ctx.uid)
          localStorage.removeItem(LOGIN);
      }
    } catch (e) {
      show({
        status: "error",
        message: "削除を完了できませんでした。同じ操作を再実行してください。",
      });
      throw e;
    }
  });
}
