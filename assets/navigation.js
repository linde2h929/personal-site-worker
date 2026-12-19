(() => {
  const root = document.documentElement;
  const main = document.getElementById("main");
  const positions = new Map();
  const listPositions = new Map();
  let shown = new URL(location.href);
  let entry = history.state?.siteEntry ?? crypto.randomUUID();
  let pending;
  let writing = false;
  let listWrite;
  let revision = 0;

  history.replaceState({ ...history.state, siteEntry: entry }, "");
  history.scrollRestoration = "manual";

  function localPage(url) {
    return url.origin === location.origin &&
      (url.pathname === "/" || url.pathname === "/resume/" ||
        /^\/projects\/[1-9]\d*\/$/.test(url.pathname) || url.pathname.startsWith("/workspace/"));
  }

  function samePage(left, right) {
    return left.pathname === right.pathname && left.search === right.search;
  }

  function listKey(url) {
    return url.pathname + url.search;
  }

  function scrollPosition() {
    return { x: window.scrollX, y: window.scrollY };
  }

  function savePosition() {
    const position = scrollPosition();
    positions.set(entry, position);
    if (main.querySelector("[data-workspace-list]")) listPositions.set(listKey(shown), position);
  }

  async function readPage(response) {
    if (!response.headers.get("content-type")?.startsWith("text/html")) {
      throw new Error("Site response is not HTML");
    }
    const document = new DOMParser().parseFromString(await response.text(), "text/html");
    const content = document.querySelector("main[data-site-page]");
    const links = document.querySelector(".header-links");
    if (!content || !links) throw new Error("Site layout is unavailable");
    // Only load the known, versioned modules declared by the destination page.
    await Promise.all(Array.from(document.head.querySelectorAll('script[type="module"][src]'), script => {
      const src = script.getAttribute("src");
      if (!/^\/static\/(?:about|resume-viewer|home-image-editor)\.js\?v=[a-f0-9]{8}$/.test(src)) {
        throw new Error("Unexpected page module");
      }
      return import(src);
    }));
    return { document, content, links };
  }

  function loadShortcutIcons() {
    if (document.body.hasAttribute("data-local-site")) return;
    for (const image of main.querySelectorAll("img[data-shortcut-icon]:not([src])")) {
      image.addEventListener("load", () => image.parentElement?.setAttribute("data-icon-ready", ""), { once: true });
      image.src = image.dataset.shortcutIcon;
    }
  }

  function replacePage(page) {
    const links = document.querySelector(".header-links");
    if (!links.isEqualNode(page.links)) links.replaceWith(page.links);
    for (const selector of [".brand-name", ".brand-mark", ".site-name"]) {
      const text = page.document.querySelector(selector)?.textContent;
      const element = document.querySelector(selector);
      if (element && text != null && element.textContent !== text) element.textContent = text;
    }
    main.replaceChildren(...page.content.childNodes);
    loadShortcutIcons();
    document.title = page.document.title;
    const metadata = 'meta[name="robots"], meta[name="description"], meta[property^="og:"], meta[name="twitter:card"]';
    for (const meta of document.head.querySelectorAll(metadata)) meta.remove();
    document.head.append(...page.document.head.querySelectorAll(metadata));
    document.body.className = page.document.body.className;
  }

  loadShortcutIcons();

  function focusWithoutScrolling(target) {
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  }

  function clearLoading() {
    root.removeAttribute("data-site-loading");
    main.removeAttribute("aria-busy");
  }

  function hashTarget(url) {
    try {
      return url.hash ? document.getElementById(decodeURIComponent(url.hash.slice(1))) : null;
    } catch {
      return null;
    }
  }

  function showLocation(url, fromHistory, newContent) {
    if (fromHistory) {
      entry = history.state?.siteEntry ?? crypto.randomUUID();
      if (!history.state?.siteEntry) history.replaceState({ ...history.state, siteEntry: entry }, "");
    } else if (shown.href !== url.href) {
      entry = crypto.randomUUID();
      history.pushState({ siteEntry: entry }, "", url);
    }
    shown = url;

    const target = hashTarget(url);
    const position = fromHistory ? positions.get(entry) : null;
    if (position) {
      window.scrollTo(position.x, position.y);
    } else if (target) {
      target.scrollIntoView();
    } else {
      window.scrollTo(0, 0);
    }

    if (target || newContent) {
      focusWithoutScrolling(target ?? main.querySelector("h1") ?? main);
    }
  }

  async function visit(url, fromHistory = false) {
    // A cancelled visit may have superseded the update for the visible page.
    const refresh = pending?.afterWrite;
    pending?.controller.abort();
    pending = undefined;
    clearLoading();
    savePosition();

    if (!refresh && samePage(url, shown)) {
      showLocation(url, fromHistory, false);
      return;
    }

    revision++;
    const controller = new AbortController();
    pending = { controller, url, fromHistory, afterWrite: refresh || Boolean(listWrite) };
    root.setAttribute("data-site-loading", "");
    main.setAttribute("aria-busy", "true");

    try {
      // Read the destination only after the server has handled the form.
      if (listWrite) await listWrite;
      if (controller.signal.aborted) return;
      const response = await fetch(url, {
        mode: "same-origin", credentials: "same-origin", cache: "no-store",
        redirect: "error", signal: controller.signal,
      });
      if (!response.ok) throw new Error("Navigation requires a full page");
      const next = await readPage(response);
      if (controller.signal.aborted) return;
      replacePage(next);
      showLocation(url, fromHistory, true);
    } catch {
      if (!controller.signal.aborted) {
        if (fromHistory) location.replace(url);
        else location.assign(url);
      }
    } finally {
      if (pending?.controller === controller) {
        pending = undefined;
        clearLoading();
      }
    }
  }

  function syncList(current, next) {
    const list = current.querySelector(".item-list");
    const nextList = next.querySelector(".item-list");
    const rows = new Map(Array.from(list.children, row => [row.dataset.recordId, row]));
    const focused = document.activeElement;
    const taskId = focused?.matches(".task-toggle") ? focused.closest("[data-record-id]")?.dataset.recordId : null;
    let cursor = list.firstElementChild;
    for (const incoming of Array.from(nextList.children)) {
      const existing = rows.get(incoming.dataset.recordId);
      const row = existing?.dataset.recordVersion === incoming.dataset.recordVersion ? existing : incoming;
      if (row !== cursor) list.insertBefore(row, cursor);
      cursor = row.nextElementSibling;
      if (row === existing) rows.delete(row.dataset.recordId);
    }
    for (const row of rows.values()) row.remove();
    list.hidden = nextList.hidden;
    loadShortcutIcons();
    current.querySelector(".list-empty").hidden = next.querySelector(".list-empty").hidden;
    const records = current.closest("[data-workspace-records]");
    if (records) updateBulkControls(records);
    if (focused && !focused.isConnected) {
      const updated = taskId ? Array.from(list.children).find(row => row.dataset.recordId === taskId) : null;
      focusWithoutScrolling(updated?.querySelector(".task-toggle") ?? current);
    }
  }

  function updateBulkControls(records) {
    const count = records.querySelectorAll(".bulk-pick:checked").length;
    records.querySelector("[data-bulk-count]").textContent = `已选 ${count} 项`;
    records.querySelector("[data-bulk-open]").disabled = count === 0;
    records.querySelector("[data-bulk-toggle]").disabled = !records.querySelector(".bulk-pick");
    return count;
  }

  function setBulkMode(records, enabled) {
    records.toggleAttribute("data-bulk-mode", enabled);
    const toggle = records.querySelector("[data-bulk-toggle]");
    toggle.textContent = enabled ? "取消多选" : "批量删除";
    toggle.setAttribute("aria-expanded", String(enabled));
    records.querySelector("#bulk-controls").hidden = !enabled;
    if (!enabled) {
      for (const input of records.querySelectorAll(".bulk-pick:checked")) input.checked = false;
    }
    updateBulkControls(records);
  }

  function formProblem(form, details, field) {
    let feedback = form.querySelector("[data-workspace-problem]");
    if (!feedback) {
      feedback = document.createElement("p");
      feedback.className = "errorlist";
      feedback.setAttribute("data-workspace-problem", "");
      feedback.setAttribute("role", "alert");
      form.prepend(feedback);
    }
    feedback.textContent = details;
    feedback.tabIndex = -1;
    if (field) {
      feedback.id = "form-error";
      field.setAttribute("aria-invalid", "true");
      field.setAttribute("aria-describedby", [field.getAttribute("aria-describedby"), feedback.id].filter(Boolean).join(" "));
    }
    feedback.focus();
  }

  function applyMutation(page, destination, notice, settings) {
    const current = main.querySelector("[data-workspace-list]");
    const next = page.content.querySelector("[data-workspace-list]");
    if (!next && !(settings && page.content.querySelector("[data-workspace-settings]"))) {
      throw new Error("Updated content is unavailable");
    }
    if (current && samePage(shown, destination)) {
      const position = scrollPosition();
      syncList(current, next);
      window.scrollTo(position.x, position.y);
    } else {
      const position = listPositions.get(listKey(destination)) ?? { x: 0, y: 0 };
      history.replaceState({ ...history.state, siteEntry: entry }, "", destination);
      shown = destination;
      replacePage(page);
      focusWithoutScrolling(main.querySelector("h1") ?? main);
      window.scrollTo(position.x, position.y);
    }
    if (notice) {
      const feedback = document.createElement("p");
      feedback.className = "workspace-notice";
      feedback.setAttribute("role", "status");
      feedback.textContent = notice;
      main.querySelector("[data-workspace-list]").before(feedback);
    }
  }

  async function prepareCover(fields, file) {
    if (file.size > 5 * 1024 * 1024 || !["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      throw new Error("Invalid cover");
    }
    const image = await createImageBitmap(file);
    try {
      const width = Math.min(image.width, image.height * 1.6);
      const height = width / 1.6;
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      for (const [name, limit] of [["cover", 1200], ["thumbnail", 480]]) {
        canvas.width = Math.max(1, Math.round(Math.min(width, limit)));
        canvas.height = Math.max(1, Math.round(canvas.width / 1.6));
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, (image.width - width) / 2, (image.height - height) / 2,
          width, height, 0, 0, canvas.width, canvas.height);
        const jpeg = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", .85));
        if (jpeg?.type !== "image/jpeg") throw new Error("JPEG conversion failed");
        fields.set(name, jpeg, name + ".jpg");
      }
    } finally {
      image.close();
    }
  }

  async function submitWorkspace(form, button) {
    if (writing) {
      if (!form.hasAttribute("aria-busy")) formProblem(form, "正在处理上一项，请稍候。");
      return;
    }
    writing = true;
    const submittedAt = revision;
    const stillHere = () => revision === submittedAt && form.isConnected;
    const notice = form.dataset.workspaceNotice;
    const fields = new FormData(form);
    if (button?.name && !button.disabled) fields.append(button.name, button.value);
    form.querySelector("[data-workspace-problem]")?.remove();
    for (const field of form.querySelectorAll('[aria-describedby~="form-error"]')) {
      field.removeAttribute("aria-invalid");
      const help = field.getAttribute("aria-describedby").replace("form-error", "").trim();
      if (help) field.setAttribute("aria-describedby", help);
      else field.removeAttribute("aria-describedby");
    }
    form.setAttribute("aria-busy", "true");
    try {
      const cover = fields.get("cover");
      if (cover instanceof File && cover.size) {
        try {
          await prepareCover(fields, cover);
        } catch {
          if (stillHere()) formProblem(form, "无法处理封面，请选择不超过 5 MB 的 JPG、PNG 或 WebP 图片。", form.elements.cover);
          return;
        }
        if (!stillHere()) return;
      }
      const request = fetch(form.action, {
        method: "POST", body: form.enctype === "multipart/form-data" ? fields : new URLSearchParams(fields),
        mode: "same-origin", credentials: "same-origin", cache: "no-store",
      });
      if (/^\/workspace\/(tasks|links)\//.test(new URL(form.action).pathname)) {
        // Let navigation continue on failure. The form handles the original rejection below.
        listWrite = request.catch(() => {});
        // Restart a read that may already contain the pre-submit list.
        if (pending) void visit(pending.url, pending.fromHistory);
      }
      const response = await request;
      if (!stillHere()) return;
      if (response.status === 422) {
        const page = await readPage(response);
        const details = page.content.querySelector("[data-workspace-problem]")?.textContent;
        const invalid = page.content.querySelector('[aria-invalid="true"]');
        if (stillHere()) formProblem(form, details ?? "请检查输入后重试。", invalid && form.elements.namedItem(invalid.name));
        return;
      }
      if (response.status === 401 || response.status === 403) {
        formProblem(form, "当前无法提交，请确认登录状态后重试。");
        return;
      }
      if (!response.ok || !response.redirected) throw new Error("Submission could not be confirmed");
      const destination = new URL(response.url);
      if (!localPage(destination)) throw new Error("Unexpected form destination");
      const page = await readPage(response);
      if (stillHere()) {
        const dialog = form.hasAttribute("data-bulk-delete") ? form.closest("dialog") : null;
        applyMutation(page, destination, notice, form.hasAttribute("data-workspace-settings"));
        if (dialog?.isConnected) {
          const records = dialog.closest("[data-workspace-records]");
          dialog.close();
          setBulkMode(records, false);
          focusWithoutScrolling(records.querySelector("[data-bulk-toggle]:not(:disabled)") ??
            records.querySelector("[data-workspace-list]"));
        }
      }
    } catch {
      if (stillHere()) formProblem(form, "暂时无法确认操作结果，请先查看列表再决定是否重试。");
    } finally {
      form.removeAttribute("aria-busy");
      listWrite = undefined;
      writing = false;
    }
  }

  document.addEventListener("submit", event => {
    const form = event.target;
    if (event.defaultPrevented || !(form instanceof HTMLFormElement) ||
        !form.hasAttribute("data-workspace-action")) return;
    event.preventDefault();
    void submitWorkspace(form, event.submitter ?? form.querySelector("button[name]"));
  });

  document.addEventListener("change", event => {
    if (event.target instanceof HTMLInputElement && event.target.matches(".bulk-pick")) {
      updateBulkControls(event.target.closest("[data-workspace-records]"));
    }
  });

  document.addEventListener("cancel", event => {
    if (event.target instanceof HTMLDialogElement &&
        event.target.querySelector("[data-bulk-delete][aria-busy=true]")) event.preventDefault();
  }, true);

  document.addEventListener("click", event => {
    if (event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (!(event.target instanceof Element)) return;
    const bulkButton = event.target.closest("[data-bulk-toggle], [data-bulk-open], [data-bulk-close]");
    if (bulkButton) {
      const records = bulkButton.closest("[data-workspace-records]");
      const dialog = records.querySelector("dialog");
      if (bulkButton.hasAttribute("data-bulk-toggle")) {
        setBulkMode(records, !records.hasAttribute("data-bulk-mode"));
      } else if (bulkButton.hasAttribute("data-bulk-open")) {
        const count = updateBulkControls(records);
        if (count) {
          dialog.querySelector("[data-workspace-problem]")?.remove();
          dialog.querySelector("[data-bulk-confirmation]").textContent = `将删除选中的 ${count} 项。此操作无法撤销。`;
          dialog.showModal();
        }
      } else if (!dialog.querySelector("[aria-busy=true]")) {
        dialog.close();
      }
      return;
    }
    const link = event.target.closest("a[href]");
    if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
    const url = new URL(link.href);
    if (!localPage(url)) return;
    event.preventDefault();
    void visit(url);
  });

  window.addEventListener("popstate", () => {
    const url = new URL(location.href);
    if (localPage(url)) void visit(url, true);
  });
})();
