import { handleResume, isResumePath } from "./resume.mjs";
import { fieldError, formError, escape, webUrl } from "./markup.mjs";
import { handleProjects, portfolio, projectDetail, readCover } from "./projects.mjs";
import { defaultName, handleSettings, readDisplayName } from "./settings.mjs";
import { aboutData, aboutSection, aboutStatement, defaultAbout, saveAbout } from "./about.mjs";
import { homeImageStatement, homeImageUrl, imageHeight, imageWidth, saveHomeImage, serveHomeImage } from "./home-image.mjs";

const modules = {
  links: {
    table: "bookmarks", label: "常用导航", itemLabel: "链接",
    fields: ["name", "url"],
  },
  tasks: {
    table: "tasks", label: "待办清单", itemLabel: "待办",
    fields: ["title", "due_on"],
  },
  projects: { label: "作品管理" },
  settings: { label: "站点设置" },
};

const initialBackground = "html{background:#f5f7fa}";
const securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
};

const staticHeaders = { ...securityHeaders, "Cache-Control": "public, max-age=31536000, immutable" };

const localDomains = new Set(["alt", "arpa", "corp", "example", "home", "internal", "intranet", "invalid",
  "lan", "local", "localdomain", "localhost", "onion", "private", "test"]);

function bookmarkShortcut(row, className = "") {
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

function assetUrl(name) {
  // Source-level tests run without the build banner.
  return typeof siteAssets === "undefined" ? `/static/${name}` : `/static/${name}?v=${siteAssets[name].hash}`;
}

function renderPage(name, local, origin, title, body, {
  privatePage = false, module = "", status = 200, homepage = false, resume = false, publicMeta,
} = {}) {
  const scripts = module === "settings" ? ["home-image-editor", "about"] :
    homepage ? ["about"] : resume ? ["resume-viewer"] : [];
  const description = publicMeta && escape(Array.from(publicMeta.description.replace(/\s+/g, " ").trim() || title).slice(0, 160).join(""));
  const safeName = escape(name);
  const initial = new Intl.Segmenter().segment(name)[Symbol.iterator]().next().value?.segment ?? "站";
  const navigation = privatePage
    ? '<a class="button header-button" href="/">返回首页</a>' + (local ? '' : '<a href="/signout-with-chatgpt?return_to=%2F" target="_top">退出登录</a>')
    : '<a href="/#about">关于我</a><a href="/#projects">我的作品</a><a class="button header-button" href="/workspace/">工作台</a>';
  const workspaceTabs = [
    ["", "概览"], ...Object.entries(modules).map(([key, data]) => [key, data.label]),
  ].map(([key, label]) => `<a href="/workspace/${key ? key + "/" : ""}"${key === module ? ' aria-current="page"' : ""}>${label}</a>`).join("");
  const content = privatePage
    ? `<div class="workspace wrap"><nav class="workspace-nav" aria-label="工作台导航">${workspaceTabs}</nav>${body}</div>`
    : body;
  return new Response(`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#f5f7fa"><title>${escape(title)} · ${safeName}</title>
${publicMeta ? `<meta name="description" content="${description}">
<meta property="og:title" content="${escape(title)} · ${safeName}">
<meta property="og:description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:image" content="${escape(new URL(publicMeta.image, origin).href)}">
<meta name="twitter:card" content="summary_large_image">` : '<meta name="robots" content="noindex">'}
<link rel="icon" type="image/svg+xml" href="${assetUrl("favicon.svg")}">
<style>${initialBackground}</style><link rel="stylesheet" href="${assetUrl("site.css")}">
<script defer src="${assetUrl("navigation.js")}"></script>
${scripts.map(script => `<script type="module" src="${assetUrl(script + ".js")}"></script>`).join("")}</head>
<body class="${privatePage ? "app-page" : "public-page"}"${local ? " data-local-site" : ""}>
<a class="skip-link" href="#main">跳至主要内容</a>
<header class="site-header"><nav class="header-inner" aria-label="主导航">
<a class="brand" href="/"><span class="brand-mark" aria-hidden="true">${escape(initial)}</span><span class="brand-name">${safeName}</span></a>
<div class="header-links">${navigation}</div></nav><div class="site-loading" aria-hidden="true"></div></header>
<main id="main" data-site-page>${content}</main>
<footer class="site-footer"><div class="header-inner"><span class="site-name">${safeName} · 个人网站</span><a href="/">首页</a></div></footer>
</body></html>`, {
    status,
    headers: {
      ...securityHeaders,
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'self' 'sha256-OjLtC8nuoxFq9ga2XaqCVC0m5EEaeDchaM+EpJFpTzs='; img-src 'self' data: blob: https:; script-src 'self'; worker-src 'self'; connect-src 'self'; font-src 'self' data: blob:; base-uri 'none'; form-action 'self'",
    },
  });
}

function homeOverview(pending, recent, bookmarks, unavailable) {
  const tasks = summaryTaskRows(pending, recent, "home");
  const links = bookmarks.map(row => `<li>${bookmarkShortcut(row)}</li>`).join("");
  return `<div class="home-overview wrap">
    <section class="panel home-summary home-task-card" data-workspace-list aria-labelledby="home-tasks-title">
      <div class="card-heading"><h2 id="home-tasks-title">待办事项</h2>
        <a class="text-link" href="/workspace/tasks/">查看全部待办</a></div>
      <p class="empty list-empty"${pending.length ? " hidden" : ""}>${unavailable
        ? "暂时无法加载，请稍后重试。" : "目前没有未完成的待办。"}</p>
      <ul class="item-list"${tasks ? "" : " hidden"}>${tasks}</ul>
    </section>
    <section class="panel home-summary" aria-labelledby="home-links-title">
      <div class="card-heading"><h2 id="home-links-title">常用导航</h2>
        <a class="text-link" href="/workspace/links/">管理导航</a></div>
      ${links ? `<ul class="home-summary-list">${links}</ul>` : `<p class="empty">${unavailable
        ? "暂时无法加载，请稍后重试。" : "还没有常用链接。"}</p>`}
    </section>
  </div>`;
}

async function home(env, owner, name, document) {
  let pending = [];
  let recent = [];
  let bookmarks = [];
  let projects = [];
  let imageVersion;
  let about = defaultAbout;
  let unavailable = false;
  if (owner) {
    try {
      const db = env.DB;
      const results = await db.batch([
        pendingTasks(db, owner, 3),
        recentTasks(db, owner, 1),
        db.prepare("SELECT name, url FROM bookmarks WHERE owner = ? ORDER BY name, id LIMIT 6").bind(owner),
        db.prepare("SELECT id, title, description, url, cover_key, revision FROM projects WHERE owner = ? AND visible = 1 ORDER BY id DESC").bind(owner),
        homeImageStatement(db, owner),
        aboutStatement(db, owner),
      ]);
      [pending, recent, bookmarks, projects] = results.map(result => result.results);
      imageVersion = results[4].results[0]?.version;
      about = aboutData(results[5].results[0]);
    } catch (error) {
      console.error("Home data unavailable", error?.name);
      unavailable = true;
    }
  }
  return document("个人主页", `
    <section class="hero" aria-labelledby="hero-title">
      <div class="hero-content"><p class="kicker">你好，我是</p><h1 id="hero-title">${escape(name)}</h1>
        <div class="hero-actions"><a class="button primary-button" href="#about">关于我</a>
          <a class="button outline-button" href="/resume/">查看简历</a>
          <a class="button outline-button" href="#projects">查看作品</a>
        </div></div>
      <figure class="portrait-card"><img src="${homeImageUrl(imageVersion)}" width="${imageWidth}" height="${imageHeight}" alt="${imageVersion ? `${escape(name)}的首页图片` : ""}" fetchpriority="high"></figure>
    </section>${owner ? homeOverview(pending, recent, bookmarks, unavailable) : ""}
    ${aboutSection(about)}${portfolio(projects, Boolean(owner), unavailable)}`,
  { homepage: true, publicMeta: { description: about.intro, image: homeImageUrl(imageVersion) } });
}

function days(value) {
  if (!value) return "";
  const [year, month, day] = value.split("-");
  return `<time datetime="${escape(value)}">${year}年${Number(month)}月${Number(day)}日</time>`;
}

function taskOrder() {
  return "ORDER BY due_on IS NULL, due_on ASC, id DESC";
}

function pendingTasks(db, owner, limit) {
  return db.prepare(`SELECT id, title, due_on, completed FROM tasks WHERE owner = ? AND completed = 0 ${taskOrder()} LIMIT ?`)
    .bind(owner, limit);
}

function recentTasks(db, owner, limit) {
  return db.prepare(`SELECT id, title, due_on, completed FROM tasks WHERE owner = ? AND completed = 1 AND completed_at IS NOT NULL
    ORDER BY completed_at DESC, id DESC LIMIT ?`).bind(owner, limit);
}

function taskToggle(row, completed, source = "") {
  return `<form class="task-toggle-form" action="/workspace/tasks/${row.id}/status/${source ? "?from=" + source : ""}"
    method="post" data-workspace-action>
    <button type="submit" class="task-toggle" name="completed" value="${completed ? 0 : 1}"
      aria-pressed="${completed}" aria-label="${completed ? "重新打开" : "完成"} ${escape(row.title)}"
      title="${completed ? "重新打开" : "标为完成"}"></button>
    </form>`;
}

function summaryTaskRows(pending, recent, source) {
  return [...pending, ...recent].map(row => {
    const completed = Boolean(row.completed);
    const signature = escape(JSON.stringify([row.title, row.due_on, completed]));
    return `<li data-record-id="${row.id}" data-record-version="${signature}">
      <div class="record-start">${taskToggle(row, completed, source)}
        <div class="item-main"><span class="item-name${completed ? " completed-name" : ""}">${escape(row.title)}</span>
          ${completed ? '<p class="item-meta">刚完成</p>' :
            row.due_on ? `<p class="item-meta">${days(row.due_on)} 截止</p>` : ""}</div>
      </div></li>`;
  }).join("");
}

function dashboardTasks(pending, recent) {
  const rows = summaryTaskRows(pending, recent, "overview");
  return `<section class="panel dashboard-card dashboard-task-card" data-workspace-list>
    <div class="card-heading"><span class="module-icon tasks-icon" aria-hidden="true"></span><h2>待办清单</h2>
      <a class="text-link" href="/workspace/tasks/">查看待办</a></div>
    <div class="list-empty"${pending.length ? " hidden" : ""}>
      <p class="empty">目前没有未完成的待办。</p>
      <a class="button soft-button" href="/workspace/tasks/new/">添加待办</a>
    </div>
    <ul class="item-list"${rows ? "" : " hidden"}>${rows}</ul>
  </section>`;
}

async function dashboard(db, owner, document) {
  const [{ results: bookmarks }, { results: pending }, { results: recent }] = await db.batch([
    db.prepare("SELECT name, url FROM bookmarks WHERE owner = ? ORDER BY name, id LIMIT 4").bind(owner),
    pendingTasks(db, owner, 5),
    recentTasks(db, owner, 3),
  ]);
  const cards = [
    ["links", "常用导航", "管理链接", "还没有常用链接。", "添加链接",
      bookmarks.map(row => `<li>${bookmarkShortcut(row)}</li>`).join("")],
    ["tasks"],
    ["projects", "作品管理", "管理作品", "", "添加作品", ""],
  ];
  return document("工作台", `
    <div class="workspace-heading"><h1>工作台</h1></div>
    <div class="dashboard-grid">${cards.map(([key, title, manage, empty, add, rows]) => key === "tasks"
      ? dashboardTasks(pending, recent) : `
      <section class="panel dashboard-card"><div class="card-heading">
        <span class="module-icon ${key}-icon" aria-hidden="true"></span><h2>${title}</h2>
        <a class="text-link" href="/workspace/${key}/">${manage}</a></div>
        ${rows ? `<ul class="dashboard-list">${rows}</ul>` : `${empty ? `<p class="empty">${empty}</p>` : ""}
          <a class="button soft-button" href="/workspace/${key}/new/">${add}</a>`}
      </section>`).join("")}</div>`, { privatePage: true });
}

function activePage(active) {
  return active ? ' aria-current="page"' : "";
}

async function recordList(db, owner, key, completed, document) {
  const module = modules[key];
  const task = key === "tasks";
  const base = `/workspace/${key}/`;
  const filter = task && completed ? "?status=completed" : "";
  const { results } = task
    ? await db.prepare(`SELECT id, title, due_on, selection_key FROM tasks WHERE owner = ? AND completed = ? ${taskOrder()}`).bind(owner, Number(completed)).all()
    : await db.prepare("SELECT id, name, url, selection_key FROM bookmarks WHERE owner = ? ORDER BY name, id").bind(owner).all();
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

function editor(document, key, action, row = {}, problem = "", keepCompleted = false, invalidField = "") {
  const module = modules[key];
  const heading = `${action === "new" ? "添加" : action === "edit" ? "编辑" : "删除"}${module.itemLabel}`;
  const base = `/workspace/${key}/${row.completed || keepCompleted ? "?status=completed" : ""}`;
  const field = (name, label, type, attrs = "") => `<div class="form-field"><label for="${name}">${label}</label>
    <input id="${name}" name="${name}" type="${type}" value="${escape(row[name])}"${fieldError(name === invalidField)} ${attrs}></div>`;
  const fields = key === "tasks"
    ? field("title", "标题", "text", "required maxlength=160") + field("due_on", "截止日期", "date")
    : field("name", "名称", "text", "required maxlength=100") +
      field("url", "网址", "text", 'required maxlength=2048 inputmode="url" placeholder="https://example.com"');
  const deleting = action === "delete";
  return document(heading, `<div class="editor"><a class="text-link back-link" href="${base}">返回${module.label}</a>
    <section class="panel editor-card"><h1>${heading}</h1><form method="post" class="stack-form" data-workspace-action${keepCompleted ? ' data-workspace-notice="已添加待办，可在「未完成」中查看。"' : ""}>
      ${formError(problem)}
      ${deleting ? `<p>确定删除「${escape(row.name ?? row.title)}」吗？</p>` : fields}
      <div class="form-actions"><button type="submit" class="button ${deleting ? "danger-button" : "primary-button"}">
        ${deleting ? "确认删除" : "保存"}</button><a class="button soft-button" href="${base}">取消</a></div>
    </form></section></div>`, { privatePage: true, module: key, status: problem ? 422 : 200 });
}

function renderMessage(document, status, title, description, link = "/") {
  return document(title, `<div class="wrap auth-shell"><section class="panel auth-card">
    <h1>${title}</h1><p class="muted">${description}</p>
    <div class="hero-actions"><a class="button primary-button" href="${link}" target="_top">${status === 401 ? "使用 ChatGPT 登录" : "返回首页"}</a></div>
    </section></div>`, { status });
}

function redirect(location) {
  return new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

async function writeRecord(db, request, key, action, owner, id, record, keepCompleted, { document, message }) {
  const module = modules[key];
  const base = `/workspace/${key}/`;
  const completedPage = `${base}?status=completed`;
  if (action === "delete") {
    await db.prepare(`DELETE FROM ${module.table} WHERE owner = ? AND id = ?`).bind(owner, id).run();
    return redirect(record.completed ? completedPage : base);
  }
  const form = await request.formData();
  if (action === "status") {
    const value = form.get("completed");
    if (value !== "0" && value !== "1") return message(400, "无效状态", "请选择有效的待办状态。");
    const result = await db.prepare("UPDATE tasks SET completed = ?, completed_at = ? WHERE owner = ? AND id = ?")
      .bind(Number(value), value === "1" ? new Date().toISOString() : null, owner, id).run();
    if (Number(result.meta?.changes ?? result.changes) === 0) {
      return message(409, "待办未更新", "请刷新列表后重试。");
    }
    const source = new URL(request.url).searchParams.get("from");
    if (source === "overview") return redirect("/workspace/");
    if (source === "home") return redirect("/");
    return redirect(value === "0" ? completedPage : base);
  }
  const values = Object.fromEntries(module.fields.map(name => {
    const value = form.get(name);
    return [name, typeof value === "string" ? value.trim() : ""];
  }));
  const [main, extra] = module.fields.map(name => values[name]);
  const secondary = key === "links" ? webUrl(extra) : extra;
  let error = "";
  const invalidMain = !main || main.length > (key === "links" ? 100 : 160);
  if (invalidMain) error = `请输入有效的${key === "links" ? "名称" : "标题"}。`;
  else if (key === "links" && (!secondary || secondary.length > 2048)) error = "请输入有效的 HTTP 或 HTTPS 网址。";
  else if (key === "tasks" && extra && !validDate(extra)) error = "请输入有效的截止日期。";
  if (error) return editor(document, key, action, { ...record, ...values }, error, keepCompleted, module.fields[invalidMain ? 0 : 1]);
  const [first, second] = module.fields;
  if (action === "new") {
    await db.prepare(`INSERT INTO ${module.table} (owner, ${first}, ${second}, selection_key) VALUES (?, ?, ?, ?)`)
      .bind(owner, main, secondary || null, crypto.randomUUID()).run();
  } else {
    await db.prepare(`UPDATE ${module.table} SET ${first} = ?, ${second} = ? WHERE owner = ? AND id = ?`)
      .bind(main, secondary || null, owner, id).run();
  }
  return redirect(record?.completed || keepCompleted ? completedPage : base);
}

async function deleteSelected(db, request, key, owner, completed, message) {
  const form = await request.formData();
  const selected = new Map();
  for (const value of form.getAll("selected")) {
    let pair;
    try { pair = JSON.parse(value); } catch { pair = null; }
    if (!Array.isArray(pair) || pair.length !== 2 || !Number.isSafeInteger(pair[0]) || pair[0] < 1 ||
        (pair[1] !== null && (typeof pair[1] !== "string" || !/^[0-9a-f-]{36}$/.test(pair[1])))) {
      return message(422, "无效的选择", "请重新选择要删除的记录。");
    }
    selected.set(pair[0], pair[1]);
  }
  if (!selected.size) return message(422, "请选择要删除的记录", "请回到列表后重新选择。");

  const tasks = key === "tasks";
  const scope = tasks ? " AND completed = ?" : "";
  const bindings = tasks ? [owner, Number(completed)] : [owner];
  await db.prepare(`DELETE FROM ${modules[key].table}
    WHERE owner = ?${scope}
      AND (id, coalesce(selection_key, '')) IN (
        SELECT json_extract(value, '$[0]'), coalesce(json_extract(value, '$[1]'), '')
        FROM json_each(?)
      )`).bind(...bindings, JSON.stringify([...selected])).run();
  return redirect(`/workspace/${key}/${tasks && completed ? "?status=completed" : ""}`);
}

function acceptsGzip(request) {
  let wildcard = false;
  for (const item of (request.headers.get("Accept-Encoding") ?? "").toLowerCase().split(",")) {
    const [coding, quality = "1"] = item.trim().split(/\s*;\s*q\s*=\s*/);
    if (coding === "gzip") return Number(quality) > 0;
    if (coding === "*") wildcard = Number(quality) > 0;
  }
  return wildcard;
}

function assetResponse(request, type, compressed, base64, policy) {
  const gzip = compressed && acceptsGzip(request);
  const headers = { ...policy, "Content-Type": type, Vary: "Accept-Encoding" };
  if (gzip) headers["Content-Encoding"] = "gzip";
  if (request.method === "HEAD") return new Response(null, { headers });
  const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
  const body = compressed && !gzip ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")) : bytes;
  return new Response(body, { headers, encodeBody: "manual" });
}

// Homepage visibility alone has never granted visitor access.
function publicProject(env, id) {
  return Boolean(env.SITE_OWNER_ID) && env.LOCAL_MODE !== true &&
    typeof env.PUBLIC_PROJECT_IDS === "string" &&
    env.PUBLIC_PROJECT_IDS.split(",").some(value => value.trim() === id);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const read = request.method === "GET" || request.method === "HEAD";
    if (read && path.startsWith("/static/") && typeof siteAssets !== "undefined" && Object.hasOwn(siteAssets, path.slice(8))) {
      const asset = siteAssets[path.slice(8)];
      const policy = url.searchParams.get("v") === asset.hash ? staticHeaders : { ...securityHeaders, "Cache-Control": "no-cache" };
      return assetResponse(request, asset.type, true, asset.gzip, policy);
    }
    if (read && path.startsWith("/static/pdfjs/")) {
      if (!path.startsWith(pdfAssetPrefix)) return new Response(null, { status: 404 });
      const name = path.slice(pdfAssetPrefix.length);
      if (!Object.hasOwn(pdfAssets, name)) return new Response(null, { status: 404 });
      const [type, compressed, base64] = pdfAssets[name];
      return assetResponse(request, type, compressed, base64, {
        ...securityHeaders, "Cache-Control": "private, max-age=31536000, immutable",
        "Content-Security-Policy": "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'",
      });
    }
    if (read && path === "/static/img/home-placeholder.svg") {
      return new Response(request.method === "HEAD" ? null : homePlaceholderSource, {
        headers: { ...securityHeaders, "Content-Type": "image/svg+xml", "Cache-Control": "private, max-age=3600" },
      });
    }
    const local = env.LOCAL_MODE === true;
    const owner = local ? "local-owner" : request.headers.get("oai-authenticated-user-id");
    const allowed = Boolean(owner) && owner === (env.SITE_OWNER_ID || (local ? "local-owner" : null));
    if (path === "/home-image/") {
      try {
        return await serveHomeImage(request, env, allowed ? owner : null);
      } catch (error) {
        console.error("Home image unavailable", error?.name);
        return new Response(null, { status: 503, headers: { "Cache-Control": "private, no-store" } });
      }
    }
    const cover = /^\/projects\/([1-9]\d*)\/cover\/$/.exec(path);
    if (cover) {
      try {
        const visitorAccess = !allowed && publicProject(env, cover[1]);
        return await readCover(request, env, allowed ? owner : visitorAccess ? env.SITE_OWNER_ID : null,
          Number(cover[1]), visitorAccess);
      } catch (error) {
        console.error("Project cover unavailable", error?.name);
        return new Response(null, { status: 503, headers: { "Cache-Control": "private, no-store" } });
      }
    }
    let name = defaultName;
    let settingsAvailable = true;
    if (allowed) {
      try {
        name = await readDisplayName(env.DB, owner);
      } catch (error) {
        console.error("Site settings unavailable", error?.name);
        settingsAvailable = false;
      }
    }
    const document = renderPage.bind(null, name, local, url.origin);
    const message = renderMessage.bind(null, document);
    if (read && path === "/") return home(env, allowed ? owner : null, name, document);
    const detail = /^\/projects\/([1-9]\d*)\/$/.exec(path);
    if (detail) {
      const isPublic = publicProject(env, detail[1]);
      if (!isPublic && !owner) return message(401, "登录后查看作品", "请使用你的 ChatGPT 账号登录。",
        `/signin-with-chatgpt?return_to=${encodeURIComponent(path)}`);
      if (!isPublic && !allowed) return message(403, "无法访问作品", "请使用站主账号访问。");
      if (!read) return new Response(null, { status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "private, no-store" } });
      try {
        return await projectDetail(env.DB, isPublic ? env.SITE_OWNER_ID : owner, Number(detail[1]), { document, message, isPublic });
      } catch (error) {
        console.error("Project detail unavailable", error?.name);
        return message(503, "作品暂不可用", "请稍后重试。");
      }
    }
    if (isResumePath(path)) return handleResume(request, env, { document, message, redirect }, owner, allowed);
    if (read && path === "/workspace") return redirect("/workspace/");
    if (!path.startsWith("/workspace/")) return message(404, "页面不存在", "请从首页进入。");
    if (!owner) {
      return message(401, "登录工作台", "请使用你的 ChatGPT 账号登录。",
        `/signin-with-chatgpt?return_to=${encodeURIComponent("/workspace/")}`);
    }
    if (!allowed) {
      return message(403, "无法访问工作台", "工作台仅供站主管理。");
    }
    if (!read && request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD, POST" } });
    if (request.method === "POST" && request.headers.get("Origin") !== url.origin) {
      return message(403, "请求来源无效", "请返回工作台后重试。");
    }
    const db = env.DB;
    if (!db) return message(503, "工作台暂不可用", "存储暂时无法连接。");
    try {
      if (read && path === "/workspace/") return await dashboard(db, owner, document);
      if (path === "/workspace/settings/") {
        if (!settingsAvailable) return message(503, "站点设置暂不可用", "请稍后重试。");
        return await handleSettings(request, db, owner, name, document, redirect);
      }
      if (path === "/workspace/settings/home-image/") return await saveHomeImage(request, env, owner);
      if (path === "/workspace/settings/about/") return await saveAbout(request, db, owner);
      if (path.startsWith("/workspace/projects/")) return await handleProjects(request, env, owner, { document, message, redirect });
      const bulk = /^\/workspace\/(links|tasks)\/bulk-delete\/$/.exec(path);
      if (bulk) {
        if (read) return new Response(null, { status: 405, headers: { Allow: "POST" } });
        return await deleteSelected(db, request, bulk[1], owner, url.searchParams.get("status") === "completed", message);
      }
      const match = /^\/workspace\/(links|tasks)\/(?:(new)\/|([1-9]\d*)\/(edit|delete|status)\/)?$/.exec(path);
      if (!match) return message(404, "页面不存在", "请从首页进入。");
      const [, key, newAction, rawId, itemAction] = match;
      const action = newAction || itemAction;
      if (!action && read) return await recordList(db, owner, key, url.searchParams.get("status") === "completed", document);
      if (!action || (action === "status" && (read || key !== "tasks"))) {
        return new Response(null, { status: 405, headers: { Allow: action === "status" ? "POST" : "GET, HEAD" } });
      }
      const id = Number(rawId);
      const record = rawId && Number.isSafeInteger(id)
        ? await db.prepare(`SELECT * FROM ${modules[key].table} WHERE owner = ? AND id = ?`).bind(owner, id).first()
        : null;
      if (rawId && !record) return message(404, "记录不存在", "可以从工作台重新打开列表。");
      const keepCompleted = key === "tasks" && action === "new" && url.searchParams.get("status") === "completed";
      if (read) return editor(document, key, action, record ?? {}, "", keepCompleted);
      return await writeRecord(db, request, key, action, owner, id, record, keepCompleted, { document, message });
    } catch (error) {
      console.error("Workspace operation failed", error?.name);
      return message(503, "工作台暂不可用", "请稍后重试。");
    }
  },
};
