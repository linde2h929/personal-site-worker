import { handleResume, isResumePath } from "./resume.mjs";
import { escape } from "./markup.mjs";
import { bookmarkShortcut, recordLabels, summaryTaskRows } from "./record-pages.mjs";
import { handleRecords, pendingTasks, recentTasks } from "./records.mjs";
import { handleProjects, portfolio, projectDetail, readCover } from "./projects.mjs";
import { defaultName, handleSettings, readDisplayName } from "./settings.mjs";
import { aboutData, aboutSection, aboutStatement, defaultAbout, saveAbout } from "./about.mjs";
import { homeImageStatement, homeImageUrl, imageHeight, imageWidth, saveHomeImage, serveHomeImage } from "./home-image.mjs";

const modules = {
  ...recordLabels,
  projects: { label: "作品管理" },
  settings: { label: "站点设置" },
};

const initialBackground = "html{background:#090b0d}";
const securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
};

const staticHeaders = { ...securityHeaders, "Cache-Control": "public, max-age=31536000, immutable" };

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
  const navigation = privatePage
    ? '<a class="button header-button" href="/">返回首页</a>' + (local ? '' : '<a href="/signout-with-chatgpt?return_to=%2F" target="_top">退出登录</a>')
    : `<div class="chapters"><a href="/">首页</a><a href="/#about">关于我</a><a href="/#projects">作品</a><a href="/resume/">简历</a></div>
      <a class="button header-button" href="/workspace/"><span class="grid-icon" aria-hidden="true"></span>工作台</a>`;
  const workspaceTabs = [
    ["", "概览"], ...Object.entries(modules).map(([key, data]) => [key, data.label]),
  ].map(([key, label]) => `<a href="/workspace/${key ? key + "/" : ""}"${key === module ? ' aria-current="page"' : ""}>${label}</a>`).join("");
  const content = privatePage
    ? `<div class="workspace wrap"><nav class="workspace-nav" aria-label="工作台导航">${workspaceTabs}<a href="/resume/">简历</a></nav>${body}</div>`
    : body;
  return new Response(`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#090b0d"><title>${escape(title)} · ${safeName}</title>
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
<a class="brand" href="/"><span class="brand-mark" aria-hidden="true"><img width="40" height="32" src="${assetUrl("favicon.svg")}" alt=""></span><span class="brand-name">${safeName}</span></a>
<div class="header-links">${navigation}</div></nav><div class="site-loading" aria-hidden="true"></div></header>
<main id="main" data-site-page>${content}</main>
<footer class="site-footer"><div class="header-inner"><span class="site-name">${safeName} · 个人网站</span><a href="/">首页</a></div></footer>
</body></html>`, {
    status,
    headers: {
      ...securityHeaders,
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'self' 'sha256-hNXI7vYuCIA1qdBQkKajfN0BQbRjgdlIMK6UVltLWds='; img-src 'self' data: blob: https:; script-src 'self'; worker-src 'self'; connect-src 'self'; font-src 'self' data: blob:; base-uri 'none'; form-action 'self'",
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
  const length = Array.from(name).length;
  const size = length > 12 ? "extended" : length > 4 ? "long-name" : "";
  return document("个人主页", `
    <lin-hangar data-engine="${assetUrl("assembly.js")}">
      <div class="viewport">
        <img class="hangar-plate" src="${assetUrl("hangar.webp")}" alt="雨夜机库，巨大的钢梁组成一个林字" fetchpriority="high">
        <div class="inspection" data-backdrop="${assetUrl("bay.webp")}" aria-hidden="true"></div>
        <div class="weather" aria-hidden="true"></div>
        <div class="identity">
          <p class="designation" lang="en">LIN’S HANGAR</p>
          <h1 class="${size}">${escape(name)}</h1>
          <div class="launch">
            <a href="#about" class="enter"><span>开始探索</span><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M2 7V2H7M13 2h5v5m0 6v5h-5M7 18H2v-5" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="10" cy="10" r="2"/></svg></a>
            ${owner ? '<a href="#terminal" data-quick><span class="switch-icon" aria-hidden="true"></span>快捷面板</a>' : ""}
          </div>
        </div>
        <div class="instrument">
          <a class="scroll-cue" href="#about"><span aria-hidden="true"></span>向下滚动</a>
          <div class="track" aria-hidden="true"><div></div></div>
          <button type="button" data-motion hidden aria-label="暂停动态效果"></button>
          <button type="button" data-full hidden aria-label="全屏浏览"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/></svg></button>
        </div>
      </div>
    </lin-hangar>
    <div class="profile wrap" id="about">
      <div class="profile-visual">
        <img src="${homeImageUrl(imageVersion)}" width="${imageWidth}" height="${imageHeight}" alt="${imageVersion ? `${escape(name)}的首页图片` : ""}" loading="lazy">
        <button type="button" class="bead" aria-label="拼豆彩蛋，查看生活片段" hidden></button>
      </div>
      ${aboutSection(about)}
    </div>
    ${portfolio(projects, Boolean(owner), unavailable)}
    <section class="terminal wrap" id="terminal">
      <h2>个人终端</h2>
      <div class="terminal-links"><a href="/resume/">查看简历</a><a href="/workspace/">进入工作台</a></div>
      ${owner ? homeOverview(pending, recent, bookmarks, unavailable) : ""}
    </section>
    ${owner ? '<dialog class="quick-panel" aria-label="快捷面板"><form method="dialog"><button aria-label="关闭快捷面板">×</button></form></dialog>' : ""}`,
  { homepage: true, publicMeta: { description: about.intro, image: homeImageUrl(imageVersion) } });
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
    ["tasks"],
    ["links", "常用导航", "管理链接", "还没有常用链接。", "添加链接",
      bookmarks.map(row => `<li>${bookmarkShortcut(row)}</li>`).join("")],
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

function renderMessage(document, status, title, description, link = "/") {
  return document(title, `<div class="wrap auth-shell"><section class="panel auth-card">
    <h1>${title}</h1><p class="muted">${description}</p>
    <div class="hero-actions"><a class="button primary-button" href="${link}" target="_top">${status === 401 ? "使用 ChatGPT 登录" : "返回首页"}</a></div>
    </section></div>`, { status });
}

function redirect(location) {
  return new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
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
      return await handleRecords(request, db, owner, { document, message, redirect });
    } catch (error) {
      console.error("Workspace operation failed", error?.name);
      return message(503, "工作台暂不可用", "请稍后重试。");
    }
  },
};
