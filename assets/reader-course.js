function buildSidebar(fields) {
  const sidebar = document.createElement("aside");
  sidebar.className = "section-sidebar";
  const title = document.createElement("p");
  title.textContent = "講義ノート";
  const nav = document.createElement("nav");
  nav.className = "lecture-course-nav";
  nav.setAttribute("aria-label", "講義ノートの目次");

  for (const [id, { label, sections }] of Object.entries(fields)) {
    const group = document.createElement("div");
    group.className = "course-field-group";
    group.dataset.lectureField = id;
    const row = document.createElement("div");
    row.className = "course-field-row";
    const link = document.createElement("a");
    link.className = "course-field-link";
    link.href = `/LectureNote/${id}.html`;
    link.textContent = label;
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "course-field-toggle";
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-label", `${label}の節一覧を開く`);
    const icon = document.createElement("span");
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "+";
    toggle.append(icon);
    row.append(link, toggle);
    const pane = document.createElement("div");
    pane.className = "lecture-field-toc";
    pane.hidden = true;
    const chapters = document.createElement("div");
    chapters.className = "section-nav";
    for (const [index, section] of sections.entries()) {
      const chapter = document.createElement("a");
      chapter.href = `/LectureNote/${section.id}.html`;
      chapter.dataset.sectionId = section.id;
      const number = document.createElement("span");
      number.textContent = String(index + 1).padStart(2, "0");
      chapter.append(number, ` ${section.title}`);
      chapters.append(chapter);
    }
    pane.append(chapters);
    group.append(row, pane);
    nav.append(group);
  }
  sidebar.append(title, nav);
  return sidebar;
}

function setToggleState(toggle, label, expanded) {
  if (!toggle) return;
  toggle.setAttribute("aria-expanded", String(expanded));
  toggle.setAttribute("aria-label", `${label}の節一覧を${expanded ? "閉じる" : "開く"}`);
  const icon = toggle.querySelector("span");
  if (icon) icon.textContent = expanded ? "−" : "+";
}

function buildTocDialog(fields, follow) {
  const dialog = document.createElement("dialog");
  dialog.className = "lecture-toc-dialog";
  dialog.setAttribute("aria-label", "講義ノートの目次");

  const inner = document.createElement("div");
  inner.className = "lecture-toc-dialog__inner";
  const header = document.createElement("div");
  header.className = "lecture-toc-dialog__header";
  const title = document.createElement("strong");
  title.textContent = "講義ノート 目次";
  const close = document.createElement("button");
  close.type = "button";
  close.className = "lecture-toc-dialog__close";
  close.textContent = "閉じる";
  header.append(title, close);

  const body = document.createElement("nav");
  body.className = "lecture-toc-dialog__body";
  body.setAttribute("aria-label", "全分野の目次");

  let initializing = false;
  for (const [id, { label, sections }] of Object.entries(fields)) {
    const field = document.createElement("details");
    field.className = "lecture-toc-field";
    field.dataset.dialogField = id;
    const summary = document.createElement("summary");
    const name = document.createElement("span");
    name.textContent = label;
    const count = document.createElement("small");
    count.textContent = `${sections.length}節`;
    summary.append(name, count);

    const list = document.createElement("div");
    list.className = "lecture-toc-dialog__links";
    for (const [index, section] of sections.entries()) {
      const link = document.createElement("a");
      link.href = `/LectureNote/${section.id}.html`;
      link.dataset.dialogSection = section.id;
      const number = document.createElement("span");
      number.textContent = String(index + 1).padStart(2, "0");
      link.append(number, ` ${section.title}`);
      list.append(link);
    }
    field.append(summary, list);
    field.addEventListener("toggle", () => {
      if (initializing || !field.open) return;
      initializing = true;
      for (const other of body.querySelectorAll("[data-dialog-field]")) {
        if (other !== field) other.open = false;
      }
      initializing = false;
      requestAnimationFrame(() => {
        const bodyRect = body.getBoundingClientRect();
        const fieldRect = field.getBoundingClientRect();
        body.scrollTop = Math.max(0, body.scrollTop + fieldRect.top - bodyRect.top - 8);
      });
    });
    body.append(field);
  }

  inner.append(header, body);
  dialog.append(inner);
  document.body.append(dialog);

  let restoreFocus = true;
  let lastTrigger = null;

  const finishClose = () => {
    if (restoreFocus && lastTrigger?.isConnected) lastTrigger.focus({ preventScroll: true });
    restoreFocus = true;
  };
  const closeDialog = (shouldRestore = true) => {
    restoreFocus = shouldRestore;
    if (typeof dialog.close === "function" && dialog.open) dialog.close();
    else {
      dialog.removeAttribute("open");
      finishClose();
    }
  };

  close.addEventListener("click", () => closeDialog(true));
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      closeDialog(true);
      return;
    }
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest("a[data-dialog-section]");
    if (!link) return;
    if (follow(link.dataset.dialogSection)) {
      event.preventDefault();
      closeDialog(false);
    } else {
      closeDialog(false);
    }
  });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeDialog(true);
  });
  dialog.addEventListener("close", finishClose);

  return {
    dialog,
    open(trigger, activeField, activeKey) {
      lastTrigger = trigger;
      restoreFocus = true;
      initializing = true;
      for (const field of body.querySelectorAll("[data-dialog-field]")) {
        field.open = field.dataset.dialogField === activeField;
      }
      initializing = false;
      let activeLink = null;
      for (const link of body.querySelectorAll("[data-dialog-section]")) {
        const current = link.dataset.dialogSection === activeKey;
        link.classList.toggle("is-active", current);
        if (current) {
          link.setAttribute("aria-current", "page");
          activeLink = link;
        } else {
          link.removeAttribute("aria-current");
        }
      }
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
      close.focus({ preventScroll: true });
      if (activeLink) {
        requestAnimationFrame(() => {
          const bodyRect = body.getBoundingClientRect();
          const linkRect = activeLink.getBoundingClientRect();
          body.scrollTop = Math.max(0, body.scrollTop + linkRect.top - bodyRect.top - (body.clientHeight - linkRect.height) / 2);
        });
      }
    },
    dispose() {
      dialog.remove();
    },
  };
}

export function createReaderCourse({ stream, fields, sidebar, follow }) {
  const rail = document.createElement("div");
  rail.className = "atlas-reader-course";
  rail.hidden = true;
  sidebar ??= buildSidebar(fields);
  rail.append(sidebar);
  stream.prepend(rail);

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const groups = Array.from(sidebar.querySelectorAll("[data-lecture-field]"), (group) => ({
    group,
    link: group.querySelector(".course-field-link"),
    label: group.querySelector(".course-field-link").textContent.trim(),
    toggle: group.querySelector(".course-field-toggle"),
    pane: group.querySelector(".lecture-field-toc"),
    nav: group.querySelector(".section-nav"),
  }));
  const chapters = sidebar.querySelectorAll("[data-section-id]");
  let activeField;
  let activeKey;
  let subnav;
  let tocDialog;
  const events = new AbortController();

  const header = document.querySelector(".site-header");
  const triggers = new Set();
  let headerObserver;

  const openToc = (trigger) => {
    tocDialog ??= buildTocDialog(fields, follow);
    tocDialog.open(trigger, activeField, activeKey);
  };

  const syncTriggers = () => {
    for (const trigger of triggers) trigger.hidden = rail.hidden;
  };

  const mountDesktopTrigger = () => {
    const inner = header?.querySelector(".header-inner");
    if (!inner || inner.querySelector(".lecture-toc-trigger--desktop")) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "lecture-toc-trigger lecture-toc-trigger--desktop";
    button.textContent = "目次";
    button.setAttribute("aria-label", "講義ノートの目次を開く");
    button.setAttribute("aria-haspopup", "dialog");
    button.hidden = rail.hidden;
    button.addEventListener("click", () => openToc(button), { signal: events.signal });
    inner.append(button);
    triggers.add(button);
  };

  const mountCompactTrigger = () => {
    const mini = header?.querySelector(".app-mini-nav");
    if (!mini) return false;
    if (mini.querySelector(".lecture-toc-trigger--compact")) return true;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "app-mini-nav__toggle lecture-toc-trigger lecture-toc-trigger--compact";
    button.textContent = "目次";
    button.setAttribute("aria-label", "講義ノートの目次を開く");
    button.setAttribute("aria-haspopup", "dialog");
    button.hidden = rail.hidden;
    button.addEventListener("click", () => {
      const menuToggle = mini.querySelector('.app-mini-nav__toggle[aria-controls="atlas-compact-menu"]');
      if (menuToggle?.getAttribute("aria-expanded") === "true") menuToggle.click();
      openToc(button);
    }, { signal: events.signal });
    const menuToggle = mini.querySelector(".app-mini-nav__toggle");
    if (menuToggle) menuToggle.before(button);
    else mini.append(button);
    triggers.add(button);
    return true;
  };

  if (header) {
    mountDesktopTrigger();
    if (!mountCompactTrigger()) {
      headerObserver = new MutationObserver(() => {
        if (mountCompactTrigger()) {
          syncTriggers();
          headerObserver?.disconnect();
          headerObserver = null;
        }
      });
      headerObserver.observe(header, { childList: true });
    }
  }

  sidebar.addEventListener("click", (event) => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const toggle = event.target.closest(".course-field-toggle");
    if (toggle) {
      const targetGroup = toggle.closest("[data-lecture-field]");
      const item = groups.find((entry) => entry.group === targetGroup);
      if (item) {
        const nextOpen = item.pane.hidden;
        item.pane.hidden = !nextOpen;
        setToggleState(item.toggle, item.label, nextOpen);
      }
      return;
    }
    const link = event.target.closest("a[data-section-id]");
    if (link && follow(link.dataset.sectionId)) event.preventDefault();
  }, { signal: events.signal });

  return {
    update(article) {
      rail.hidden = article.kind !== "lecture";
      syncTriggers();
      if (rail.hidden) return;

      if (article.field !== activeField) {
        activeField = article.field;
        for (const { group, link, label, toggle, pane, nav } of groups) {
          const current = group.dataset.lectureField === activeField;
          group.classList.toggle("is-current", current);
          pane.hidden = !current;
          setToggleState(toggle, label, current);
          if (current) {
            nav.id = "section-nav";
            link.setAttribute("aria-current", "true");
          } else {
            nav.removeAttribute("id");
            link.removeAttribute("aria-current");
          }
        }
      }
      const sectionChanged = article.key !== activeKey;
      activeKey = article.key;
      let currentChapter;
      for (const link of chapters) {
        const current = link.dataset.sectionId === article.key;
        link.classList.toggle("is-active", current);
        if (current) {
          link.setAttribute("aria-current", "page");
          currentChapter = link;
        } else {
          link.removeAttribute("aria-current");
        }
      }
      if (sectionChanged || !subnav?.isConnected) {
        subnav?.remove();
        subnav = null;
        const subheadings = Array.from(article.element.querySelectorAll(".section-body > h3"))
          .filter((heading) => !heading.closest("details"));
        if (subheadings.length >= 2 && currentChapter) {
          subnav = document.createElement("div");
          subnav.className = "section-subnav";
          subnav.setAttribute("aria-label", "この節の見出し");
          for (const heading of subheadings) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "section-subnav__item";
            button.textContent = heading.textContent.trim().replace(/\s+/g, " ");
            button.addEventListener("click", () => {
              heading.scrollIntoView({ block: "start", behavior: reduceMotion.matches ? "instant" : "smooth" });
              heading.tabIndex = -1;
              heading.focus({ preventScroll: true });
            }, { signal: events.signal });
            subnav.append(button);
          }
          currentChapter.after(subnav);
        }
      }
      if (currentChapter && sidebar.clientHeight && sidebar.scrollHeight > sidebar.clientHeight) {
        const bounds = sidebar.getBoundingClientRect();
        const chapter = currentChapter.getBoundingClientRect();
        if (chapter.top < bounds.top) sidebar.scrollTop += chapter.top - bounds.top;
        if (chapter.bottom > bounds.bottom) sidebar.scrollTop += chapter.bottom - bounds.bottom;
      }
    },
    dispose() {
      headerObserver?.disconnect();
      events.abort();
      for (const trigger of triggers) trigger.remove();
      triggers.clear();
      tocDialog?.dispose();
    },
  };
}
