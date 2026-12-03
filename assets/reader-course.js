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
    const link = document.createElement("a");
    link.className = "course-field-link";
    link.href = `/LectureNote/${id}.html`;
    link.textContent = label;
    const pane = document.createElement("div");
    pane.className = "lecture-field-toc";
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
    group.append(link, pane);
    nav.append(group);
  }
  sidebar.append(title, nav);
  return sidebar;
}

export function createReaderCourse({ stream, fields, sidebar, follow }) {
  const rail = document.createElement("div");
  rail.className = "atlas-reader-course";
  rail.hidden = true;
  sidebar ??= buildSidebar(fields);
  rail.append(sidebar);
  stream.prepend(rail);

  const groups = Array.from(sidebar.querySelectorAll("[data-lecture-field]"), (group) => ({
    group,
    link: group.querySelector(".course-field-link"),
    pane: group.querySelector(".lecture-field-toc"),
    nav: group.querySelector(".section-nav"),
  }));
  const chapters = sidebar.querySelectorAll("[data-section-id]");
  let activeField;
  const events = new AbortController();
  sidebar.addEventListener("click", (event) => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest("a[data-section-id]");
    if (link && follow(link.dataset.sectionId)) event.preventDefault();
  }, { signal: events.signal });

  return {
    update(article) {
      rail.hidden = article.kind !== "lecture";
      if (rail.hidden) return;

      if (article.field !== activeField) {
        activeField = article.field;
        for (const { group, link, pane, nav } of groups) {
          const current = group.dataset.lectureField === activeField;
          group.classList.toggle("is-current", current);
          pane.hidden = !current;
          if (current) {
            nav.id = "section-nav";
            link.setAttribute("aria-current", "true");
          } else {
            nav.removeAttribute("id");
            link.removeAttribute("aria-current");
          }
        }
      }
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
      if (currentChapter && sidebar.clientHeight && sidebar.scrollHeight > sidebar.clientHeight) {
        const bounds = sidebar.getBoundingClientRect();
        const chapter = currentChapter.getBoundingClientRect();
        if (chapter.top < bounds.top) sidebar.scrollTop += chapter.top - bounds.top;
        if (chapter.bottom > bounds.bottom) sidebar.scrollTop += chapter.bottom - bounds.bottom;
      }
    },
    dispose() {
      events.abort();
    },
  };
}
