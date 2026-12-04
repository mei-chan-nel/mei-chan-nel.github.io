import {
  subscribe,
  start,
  login,
  sync,
  logout,
  eraseCloud,
  switchAccount,
} from "../assets/transfer/session.mjs";
import { GROUPS, count } from "../assets/transfer/model.mjs";
import { capture } from "../assets/transfer/local.mjs";
const $ = (id) => document.getElementById(id);
const labels = {
  learning: "解答履歴",
  saved: "保存問題",
  read: "既読用語",
  favorite: "お気に入り用語",
  exams: "受験履歴",
  pauses: "中断した演習",
  programs: "保存済みプログラム",
  labs: "Labの保存データ",
};
const states = {
  working: "同期中",
  synced: "同期済み",
  pending: "未同期のデータあり",
  offline: "オフライン・端末内に保存済み",
  error: "同期失敗",
  initial: "初回データ引き継ぎ未完了",
  choice: "初回データ引き継ぎ未完了",
  foreign: "アカウントの切り替え待ち",
  reset: "クラウド削除後・自動同期停止中",
};
let current,
  preview,
  busy = false,
  canceled = false;
function choices(s) {
  $("choices").replaceChildren();
  for (const [g, label] of Object.entries(labels)) {
    const groups = g === "labs" ? ["circuit", "flow", "cpu"] : [g];
    if (!groups.some((k) => s.differences.includes(k))) continue;
    const n = groups.reduce(
      ([a, b], k) => [a + s.counts[k][0], b + s.counts[k][1]],
      [0, 0],
    );
    const field = document.createElement("label"),
      select = document.createElement("select");
    field.textContent =
      label + "（端末 " + n[0] + "件 ／ クラウド " + n[1] + "件）";
    select.dataset.groups = groups.join(",");
    const options =
      g === "learning"
        ? [
            ["count-cloud", "解答回数が多い方を優先（同数ならクラウド）"],
            ["cloud-first", "クラウドの後ろに端末の履歴を連結"],
            ["device-first", "端末の後ろにクラウドの履歴を連結"],
            ["history-cloud", "競合する問題はクラウド側で上書き"],
          ]
        : [
            ["merge", "両方のデータを統合する"],
            ["cloud", "クラウドのデータを使用する"],
            ["local", "この端末のデータを使用する"],
          ];
    for (const [v, l] of options) select.add(new Option(l, v));
    field.append(select);
    $("choices").append(field);
  }
  const note = document.createElement("p");
  note.className = "hint";
  note.textContent =
    "履歴を連結すると、両方に共通する解答も回数に含まれることがあります。学習日は両方の記録をまとめます。";
  $("choices").append(note);
}
function render(s) {
  current = s;
  const member = !!s.user,
    foreign = s.status === "foreign";
  $("guest").hidden = member;
  $("member").hidden = !member;
  $("login").disabled = busy || s.status === "loading";
  $("account").textContent = s.user?.email || s.user?.displayName || "";
  $("status").textContent = states[s.status] || "";
  $("last").textContent = s.last
    ? new Intl.DateTimeFormat("ja-JP", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(s.last)
    : "未同期";
  $("management").hidden = !member || foreign;
  $("sync").hidden = foreign;
  $("switch-account").hidden = !foreign;
  $("reset").hidden = s.status !== "reset";
  $("merge").hidden = s.status !== "choice" || canceled;
  if (!member) preview = null;
  if (s.status === "choice" && preview !== s.view) {
    preview = s.view;
    choices(s);
    $("recommended").checked = true;
    $("choices").hidden = true;
  }
  $("notice").textContent = foreign
    ? "この端末には前のアカウントの記録があります。前の記録を端末に残す場合はログアウトしてください。今のアカウントに切り替えると、この端末の前の記録を削除します。"
    : s.message || "";
  $("counts").hidden = !member || foreign;
  if (member && !foreign)
    try {
      const d = capture(localStorage);
      $("counts").textContent =
        "この端末の記録　" +
        ["learning", "saved", "read", "exams", "programs"]
          .map((g) => labels[g] + " " + count(g, d[g]) + "件")
          .join(" ／ ");
    } catch {
      $("counts").hidden = true;
    }
  for (const b of document.querySelectorAll(
    "#member button,#merge button,#management button,#reset button",
  ))
    b.disabled = busy || s.status === "working";
}
subscribe(render);
function run(fn) {
  return async () => {
    if (busy) return;
    busy = true;
    render(current);
    let note;
    try {
      note = await fn();
    } catch (e) {
      if (
        ["auth/popup-closed-by-user", "auth/cancelled-popup-request"].includes(
          e?.code,
        )
      )
        note = "ログイン操作をキャンセルしました。";
      else if (e?.code === "auth/popup-blocked")
        note =
          "ログイン画面を開けませんでした。このサイトのポップアップを許可してお試しください。";
      else if (e?.code === "auth/unauthorized-domain")
        note =
          "このドメインからのログインが許可されていません。サイト管理者にお知らせください。";
      else
        note =
          current.message ||
          "操作を完了できませんでした。通信とログイン状態を確認してください。";
    } finally {
      busy = false;
      render(current);
      if (typeof note === "string") $("notice").textContent = note;
    }
  };
}
function ask(title, message, label, device = false) {
  const d = $("confirm");
  $("dialog-title").textContent = title;
  $("dialog-message").textContent = message;
  $("dialog-ok").textContent = label;
  $("device-choice").hidden = !device;
  $("keep").checked = true;
  d.returnValue = "";
  d.showModal();
  return new Promise((resolve) =>
    d.addEventListener("close", () => resolve(d.returnValue === "ok"), {
      once: true,
    }),
  );
}
$("login").onclick = run(login);
$("sync").onclick = run(async () => {
  canceled = false;
  await sync({ all: true, force: true });
});
$("recommended").onchange = $("advanced").onchange = () => {
  $("choices").hidden = !$("advanced").checked;
};
$("accept").onclick = run(async () => {
  const choice = {};
  if ($("advanced").checked)
    for (const s of $("choices").querySelectorAll("select"))
      for (const g of s.dataset.groups.split(",")) choice[g] = s.value;
  await sync({ all: true, force: true, choice, view: preview });
});
$("cancel").onclick = () => {
  canceled = true;
  $("merge").hidden = true;
  $("notice").textContent =
    "引き継ぎを保留しました。「今すぐ同期する」から再開できます。";
};
$("logout").onclick = run(async () => {
  const foreign = current.status === "foreign";
  if (
    !(await ask(
      "ログアウト",
      foreign
        ? "現在のログインを終了します。"
        : "未同期の変更を送信します。端末に残した記録とログアウト後に追加する記録は、このアカウントの端末データとして扱います。",
      "ログアウト",
      !foreign,
    ))
  )
    return;
  const erase = !foreign && $("remove").checked;
  if (
    (await logout(erase))?.unconfirmed &&
    (await ask(
      "クラウドへの保存を確認できません",
      erase
        ? "この端末の未同期データも削除され、復元できません。削除してログアウトしますか？"
        : "未同期の変更を端末に残します。同じアカウントで再度ログインすると同期を再開できます。",
      "ログアウトする",
    ))
  )
    await logout(erase, true);
});
$("switch-account").onclick = run(async () => {
  if (
    await ask(
      "この端末のアカウントを切り替える",
      "前のアカウントの学習記録・未同期の変更・下書きをこの端末から削除します。未同期の変更は復元できません。前のアカウントのクラウドデータは保持されます。",
      "端末の記録を削除して切り替える",
    )
  )
    await switchAccount();
});
for (const account of [false, true])
  $(account ? "erase-account" : "erase-cloud").onclick = run(async () => {
    if (
      await ask(
        account
          ? "Study Atlasの認証アカウントを削除"
          : "クラウド上のデータを削除",
        account
          ? "Googleで本人確認し、クラウドの全記録、Study Atlasの認証登録、この端末の学習記録を削除します。Google アカウントは引き続き使えます。"
          : "クラウドの全記録を削除し、自動同期を停止します。この端末の学習記録は残ります。",
        "削除する",
      )
    )
      await eraseCloud(account);
  });
for (const mode of ["cloud", "merge"])
  $("reset-" + mode).onclick = run(async () => {
    if (
      await ask(
        "引き継ぎを再開",
        mode === "cloud"
          ? "この端末の記録を現在のクラウドの内容に置き換えます。"
          : "この端末の記録をクラウドに再登録します。",
        "再開する",
      )
    )
      await sync({
        all: true,
        force: true,
        reset: true,
        choice: Object.fromEntries(GROUPS.map((g) => [g, mode])),
      });
  });
start().catch(() => {});
