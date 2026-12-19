import { escape, fieldError, formError, webUrl } from "./markup.mjs";

export const recordLabels = {
  links: { label: "常用导航", itemLabel: "链接" },
  tasks: { label: "待办清单", itemLabel: "待办" },
};

const localDomains = new Set(["alt", "arpa", "corp", "example", "home", "internal", "intranet", "invalid",
  "lan", "local", "localdomain", "localhost", "onion", "private", "test"]);

export function bookmarkShortcut(row, className = "") {
  const href = webUrl(row.url);
  let icon = "";
  if (href) {
    const url = new URL(href);
    const host = url.hostname.replace(/\.$/, "");
    const suffix = host.split(".").at(-1);
    if (url.protocol === "https:" && !url.port && host.includes(".") &&
        /^(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(suffix) && !localDomains.has(suffix)) {
      icon = `https://${host}/favicon.ico`;
    }
  }
  const name = escape(row.name);
  const initial = escape(Array.from(row.name.trim())[0] ?? "↗");
  return `<a class="shortcut${className ? " " + className : ""}" href="${escape(href)}" target="_blank" rel="noopener noreferrer" title="${name}">
    <span class="shortcut-icon" aria-hidden="true"><span>${initial}</span>${icon
      ? `<img data-shortcut-icon="${escape(icon)}" alt="" width="18" height="18" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
      : ""}</span><span class="shortcut-name">${name}</span></a>`;
}

function days(value) {
  if (!value) return "";
  const [year, month, day] = value.split("-");
  return `<time datetime="${escape(value)}">${year}年${Number(month)}月${Number(day)}日</time>`;
}

// Include the operation so an edit can never serve as a delete confirmation.
export function recordTarget(key, row, action) {
  return `${key}:${action}:${row.id}:${row.selection_key ?? ""}`;
}

function targetInput(key, row, action) {
  return `<input type="hidden" name="record" value="${escape(recordTarget(key, row, action))}">`;
}

function taskToggle(row, completed, source = "") {
  return `<form class="task-toggle-form" action="/workspace/tasks/${row.id}/status/${source ? "?from=" + source : ""}"
    method="post" data-workspace-action>
    ${targetInput("tasks", row, "status")}
    <button type="submit" class="task-toggle" name="completed" value="${completed ? 0 : 1}"
      aria-pressed="${completed}" aria-label="${completed ? "重新打开" : "完成"} ${escape(row.title)}"
      title="${completed ? "重新打开" : "标为完成"}"></button>
    </form>`;
}

export function summaryTaskRows(pending, recent, source) {
  return [...pending, ...recent].map(row => {
    const completed = Boolean(row.completed);
    const signature = escape(JSON.stringify([row.selection_key, row.title, row.due_on, completed]));
    return `<li data-record-id="${row.id}" data-record-version="${signature}">
      <div class="record-start">${taskToggle(row, completed, source)}
        <div class="item-main"><span class="item-name${completed ? " completed-name" : ""}">${escape(row.title)}</span>
          ${completed ? '<p class="item-meta">刚完成</p>' :
            row.due_on ? `<p class="item-meta">${days(row.due_on)} 截止</p>` : ""}</div>
      </div></li>`;
  }).join("");
}

function activePage(active) {
  return active ? ' aria-current="page"' : "";
}

export function recordList(results, key, completed, document) {
  const module = recordLabels[key];
  const task = key === "tasks";
  const base = `/workspace/${key}/`;
  const filter = task && completed ? "?status=completed" : "";
  const filters = task ? `<nav class="status-nav" aria-label="待办状态">
    <a href="${base}"${activePage(!completed)}>未完成</a>
    <a href="${base}?status=completed"${activePage(completed)}>已完成</a></nav>` : "";
  const rows = results.map(row => {
    const name = escape(task ? row.title : row.name);
    const signature = escape(JSON.stringify([row.selection_key, ...(task ? [row.title, row.due_on] : [row.name, row.url])]));
    const choice = escape(JSON.stringify([row.id, row.selection_key]));
    const statusForm = task ? taskToggle(row, completed) : "";
    const title = task ? `<span class="item-name${completed ? " completed-name" : ""}">${name}</span>
      ${row.due_on ? `<p class="item-meta">${days(row.due_on)} 截止</p>` : ""}`
      : `${bookmarkShortcut(row, "item-name")}<p class="item-meta bookmark-url">${escape(row.url)}</p>`;
    return `<li data-record-id="${row.id}" data-record-version="${signature}">
      <div class="record-start">
        <input class="bulk-pick" type="checkbox" form="bulk-delete-form" name="selected" value="${choice}" aria-label="选择 ${name}">
        ${statusForm}<div class="item-main">${title}</div>
      </div><div class="item-actions">
      <a href="${base}${row.id}/edit/" aria-label="编辑 ${name}">编辑</a>
      <a class="danger-link" href="${base}${row.id}/delete/" aria-label="删除 ${name}">删除</a></div></li>`;
  }).join("");
  const empty = task ? (completed ? "还没有已完成的待办。" : "目前没有未完成的待办。") : "还没有常用链接。";
  return document(module.label, `
    <div data-workspace-records>
      <div class="workspace-heading with-action records-heading">
        <h1>${module.label}</h1>
        <div class="record-controls">
          <button type="button" class="button soft-button" data-bulk-toggle aria-expanded="false" aria-controls="bulk-controls"${rows ? "" : " disabled"}>批量删除</button>
          <a class="button primary-button" href="${base}new/${filter}">添加${module.itemLabel}</a>
        </div>
      </div>
      ${filters}
      <div class="bulk-controls" id="bulk-controls" hidden>
        <p data-bulk-count role="status">已选 0 项</p>
        <button type="button" class="button danger-button" data-bulk-open disabled>删除所选</button>
      </div>
      <div class="panel list-panel" data-workspace-list>
        <ul class="item-list"${rows ? "" : " hidden"}>${rows}</ul>
        <p class="empty list-empty"${rows ? " hidden" : ""}>${empty}</p>
      </div>
      <dialog class="panel bulk-dialog" aria-labelledby="bulk-dialog-title">
        <h2 id="bulk-dialog-title">确认批量删除</h2>
        <p data-bulk-confirmation></p>
        <form id="bulk-delete-form" action="${base}bulk-delete/${filter}" method="post" class="stack-form" data-workspace-action data-bulk-delete>
          <div class="form-actions">
            <button type="button" class="button soft-button" data-bulk-close autofocus>取消</button>
            <button type="submit" class="button danger-button">确认删除</button>
          </div>
        </form>
      </dialog>
    </div>`,
  { privatePage: true, module: key });
}

export function editor(document, key, action, row = {}, problem = "", keepCompleted = false, invalidField = "") {
  const module = recordLabels[key];
  const heading = `${action === "new" ? "添加" : action === "edit" ? "编辑" : "删除"}${module.itemLabel}`;
  const base = `/workspace/${key}/${row.completed || keepCompleted ? "?status=completed" : ""}`;
  const field = (name, label, type, attrs = "") => `<div class="form-field"><label for="${name}">${label}</label>
    <input id="${name}" name="${name}" type="${type}" value="${escape(row[name])}"${fieldError(name === invalidField)} ${attrs}></div>`;
  const fields = key === "tasks"
    ? field("title", "标题", "text", "required maxlength=160") + field("due_on", "截止日期", "date")
    : field("name", "名称", "text", "required maxlength=100") +
      field("url", "网址", "text", 'required maxlength=2048 inputmode="url" placeholder="https://example.com"');
  const deleting = action === "delete";
  const path = action === "new" ? "new/" + (keepCompleted ? "?status=completed" : "") : `${row.id}/${action}/`;

  return document(heading, `<div class="editor"><a class="text-link back-link" href="${base}">返回${module.label}</a>
    <section class="panel editor-card"><h1>${heading}</h1><form action="/workspace/${key}/${path}" method="post" class="stack-form" data-workspace-action${keepCompleted ? ' data-workspace-notice="已添加待办，可在「未完成」中查看。"' : ""}>
      ${action === "new" ? "" : targetInput(key, row, action)}
      ${formError(problem)}
      ${deleting ? `<p>确定删除「${escape(row.name ?? row.title)}」吗？</p>` : fields}
      <div class="form-actions"><button type="submit" class="button ${deleting ? "danger-button" : "primary-button"}">
        ${deleting ? "确认删除" : "保存"}</button><a class="button soft-button" href="${base}">取消</a></div>
    </form></section></div>`, { privatePage: true, module: key, status: problem ? 422 : 200 });
}
