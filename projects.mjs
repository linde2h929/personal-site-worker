import { fieldError, formError, escape, webUrl } from "./markup.mjs";
import { readUploadForm } from "./uploads.mjs";

const workspace = "/workspace/projects/";
const imageLimit = 5 * 1024 * 1024;
const thumbLimit = 512 * 1024;
const hasThumbnail = key => key.endsWith(".pair");
const coverUrl = (project, small = false) => `/projects/${project.id}/cover/?v=${encodeURIComponent(project.revision)}` +
  (small && hasThumbnail(project.cover_key) ? "&amp;size=small" : "");
const detailFields = [["background", "背景"], ["contribution", "我做了什么"], ["result", "结果"]];
const detailLinks = [["demo", "演示链接"], ["source", "源码链接"]];
const detailsLimit = 2000;

function externalLink(url, label) {
  return url ? `<a class="text-link" href="${escape(url)}" target="_blank" rel="noopener noreferrer">${label}</a>` : "";
}

export function portfolio(rows, canManage, unavailable) {
  return `<section class="projects wrap" id="projects" aria-labelledby="projects-title">
    <div class="projects-heading">
      <h2 id="projects-title">我的作品</h2>
      ${canManage ? `<a class="button outline-button" href="${workspace}">管理作品</a>` : ""}
    </div>
    ${rows.length ? `<div class="project-grid">${rows.map(project => `
      <article class="panel project-card">
        ${project.cover_key ? `<img class="project-cover" src="${coverUrl(project, true)}" width="480" height="300" alt="" loading="lazy" decoding="async">` : ""}
        <div class="project-body">
          <h3><a class="project-card-link" href="/projects/${project.id}/">${escape(project.title)}</a></h3>
          <p>${escape(project.description)}</p>
          ${externalLink(webUrl(project.url), "访问作品")}
        </div>
      </article>`).join("")}</div>` : `<div class="panel project-empty">
      <h3>${unavailable ? "作品暂时无法加载" : canManage ? "这里将展示你的作品" : "登录后查看作品"}</h3>
      ${canManage && !unavailable ? `<p>从一个项目开始，添加标题、简介和封面。</p>
        <a class="button primary-button" href="${workspace}new/">添加第一个作品</a>` : ""}
    </div>`}
  </section>`;
}

export async function projectDetail(db, owner, id, { document, message, isPublic = false }) {
  const project = Number.isSafeInteger(id) && await db.prepare("SELECT * FROM projects WHERE owner = ? AND id = ? AND visible = 1")
    .bind(owner, id).first();
  if (!project) return message(404, "作品不存在", "请从首页的我的作品进入。");
  const details = JSON.parse(project.details);
  const links = [externalLink(webUrl(project.url), "访问作品"),
    ...detailLinks.map(([key, label]) => externalLink(webUrl(details[key]), label))].filter(Boolean);
  return document(project.title, `<section class="projects wrap editor project-detail">
    <a class="text-link back-link" href="/#projects">返回我的作品</a>
    <article class="panel project-card"><div class="project-body">
      <h1>${escape(project.title)}</h1>
      <p>${escape(project.description)}</p>
      ${project.cover_key ? `<img class="project-detail-cover" width="1200" height="750" src="${coverUrl(project)}" alt="作品封面">` : ""}
      ${detailFields.map(([key, label]) => details[key] ? `<section><h2>${label}</h2><p>${escape(details[key])}</p></section>` : "").join("")}
      ${links.length ? `<div class="form-actions">${links.join("")}</div>` : ""}
    </div></article></section>`, {
    publicMeta: isPublic ? {
      description: project.description,
      image: project.cover_key ? coverUrl(project) : "/static/img/home-placeholder.svg",
    } : undefined,
  });
}

function listPage(rows, document) {
  return document("作品管理", `
    <div class="workspace-heading with-action records-heading"><h1>作品管理</h1>
      <a class="button primary-button" href="${workspace}new/">添加作品</a></div>
    <div class="panel list-panel" data-workspace-list>
      <ul class="item-list"${rows.length ? "" : " hidden"}>${rows.map(row => `
        <li data-record-id="${row.id}" data-record-version="${escape(row.revision)}">
          <div class="record-start">
            ${row.cover_key ? `<img class="project-thumb" src="${coverUrl(row, true)}" width="48" height="42" alt="" loading="lazy">` : ""}
            <div class="item-main"><span class="item-name">${escape(row.title)}</span>
              <p class="item-meta">${row.visible ? "首页展示中" : "已下架"}</p></div>
          </div>
          <div class="item-actions">
            <a href="${workspace}${row.id}/edit/" aria-label="编辑 ${escape(row.title)}">编辑</a>
            <form method="post" action="${workspace}${row.id}/visibility/" data-workspace-action>
              <input type="hidden" name="revision" value="${escape(row.revision)}">
              <button type="submit" class="button soft-button" name="visible" value="${row.visible ? 0 : 1}"
                aria-label="${row.visible ? "下架" : "恢复展示"} ${escape(row.title)}">${row.visible ? "下架" : "恢复展示"}</button>
            </form>
          </div>
        </li>`).join("")}</ul>
      <p class="empty list-empty"${rows.length ? " hidden" : ""}>还没有添加作品。</p>
    </div>`, { privatePage: true, module: "projects" });
}

function editor(document, project, values = project ?? { visible: true }, problem = "", invalidField = "") {
  const title = project ? "编辑作品" : "添加作品";
  const details = typeof values.details === "string" ? JSON.parse(values.details) : values.details ?? {};
  return document(title, `
    <div class="editor"><a class="text-link back-link" href="${workspace}">返回作品管理</a>
      <section class="panel editor-card project-editor"><h1>${title}</h1>
        <form action="${workspace}${project ? project.id + "/edit/" : "new/"}" method="post" enctype="multipart/form-data" class="stack-form" data-workspace-action>
          ${formError(problem)}
          ${project ? `<input type="hidden" name="revision" value="${escape(project.revision)}">` : ""}
          <div class="form-field"><label for="project-title">标题</label>
            <input id="project-title" name="title"${fieldError(invalidField === "title")} required maxlength="100" value="${escape(values.title)}"></div>
          <div class="form-field"><label for="project-description">简介</label>
            <textarea id="project-description" name="description"${fieldError(invalidField === "description")} rows="4" required maxlength="600">${escape(values.description)}</textarea></div>
          <div class="form-field"><label for="project-url">外部链接（可选）</label>
            <input id="project-url" type="text" inputmode="url" name="url"${fieldError(invalidField === "url")} maxlength="2048" value="${escape(values.url)}"></div>
          ${detailFields.map(([key, label]) => `<div class="form-field"><label for="project-${key}">${label}（可选）</label>
            <textarea id="project-${key}" name="${key}"${fieldError(invalidField === key)} rows="3" maxlength="${detailsLimit}">\n${escape(details[key])}</textarea></div>`).join("")}
          ${detailLinks.map(([key, label]) => `<div class="form-field"><label for="project-${key}">${label}（可选）</label>
            <input id="project-${key}" name="${key}"${fieldError(invalidField === key)} inputmode="url" maxlength="2048" value="${escape(details[key])}"></div>`).join("")}
          <div class="form-field"><label for="project-cover">${project?.cover_key ? "更换封面" : "上传封面"}（可选）</label>
            ${project?.cover_key ? `<img class="project-current-cover" src="${coverUrl(project)}" alt="当前封面">` : ""}
            <input id="project-cover" name="cover" type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"${fieldError(invalidField === "cover", "cover-help")}>
            <p class="item-meta" id="cover-help">支持 JPG、PNG、WebP，最大 5 MB。封面将居中裁剪为 16:10，最长边 1200 像素。</p>
          </div>
          <label class="project-visibility"><input type="checkbox" name="visible" value="1"${values.visible ? " checked" : ""}>在首页展示</label>
          <div class="form-actions"><button type="submit" class="button primary-button">保存作品</button>
            <a class="button soft-button" href="${workspace}">取消</a></div>
        </form>
      </section>
    </div>`, { privatePage: true, module: "projects", status: problem ? 422 : 200 });
}

function imageType(bytes) {
  if (bytes.length < 16) return "";
  const name = offset => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 &&
      bytes[bytes.length - 2] === 255 && bytes[bytes.length - 1] === 217) return "image/jpeg";
  if (bytes.length >= 45 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, i) => bytes[i] === value) &&
      name(12) === "IHDR" && name(bytes.length - 8) === "IEND") return "image/png";
  if (name(0) === "RIFF" && name(8) === "WEBP" && ["VP8 ", "VP8L", "VP8X"].includes(name(12)) &&
      new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true) + 8 === bytes.length) return "image/webp";
  return "";
}

async function removeCover(bucket, key) {
  try {
    await bucket.delete(key);
    if (hasThumbnail(key)) await bucket.delete(key + ".thumb");
  } catch (error) {
    console.error("Project cover cleanup failed", error?.name);
  }
}

function affected(result) {
  return Number(result.meta?.changes ?? result.changes);
}

async function save(request, env, owner, project, { document, redirect }) {
  let form;
  try {
    form = await readUploadForm(request, imageLimit + thumbLimit + 64 * 1024);
  } catch {
    return editor(document, project, undefined, "无法读取这次上传，请重新选择封面。", "cover");
  }
  if (!form) return editor(document, project, undefined, "封面文件不能超过 5 MB。", "cover");
  const previousDetails = project ? JSON.parse(project.details) : {};
  const details = Object.fromEntries([...detailFields, ...detailLinks].map(([key]) =>
    [key, String(form.get(key) ?? previousDetails[key] ?? "").trim()]));
  const values = {
    title: String(form.get("title") ?? "").trim(),
    description: String(form.get("description") ?? "").trim(),
    url: String(form.get("url") ?? "").trim(),
    visible: form.get("visible") === "1",
    details,
  };
  const invalid = (problem, field) => editor(document, project, values, problem, field);
  if (!values.title || values.title.length > 100) return invalid("请输入 1 到 100 字的标题。", "title");
  if (!values.description || values.description.length > 600) return invalid("请输入 1 到 600 字的简介。", "description");
  const url = webUrl(values.url);
  if (values.url && (!url || url.length > 2048)) return invalid("请输入有效的 HTTP 或 HTTPS 链接。", "url");
  for (const [key, label] of detailFields) {
    if (details[key].length > detailsLimit) return invalid(`${label}最多 ${detailsLimit} 字。`, key);
  }
  for (const [key, label] of detailLinks) {
    if (!details[key]) continue;
    const link = webUrl(details[key]);
    if (!link || link.length > 2048) return invalid(`${label}须为有效的 HTTP 或 HTTPS 链接。`, key);
    details[key] = link;
  }
  if (project && form.get("revision") !== project.revision) return invalid("作品已在其他页面更新，请重新打开后再编辑。");
  let coverKey = project?.cover_key ?? null;
  let coverType = project?.cover_type ?? null;
  const revision = crypto.randomUUID();
  const file = form.get("cover");
  const replacing = file instanceof File && file.size > 0;
  if (replacing) {
    if (file.size > imageLimit) return invalid("封面文件不能超过 5 MB。", "cover");
    const bytes = new Uint8Array(await file.arrayBuffer());
    coverType = imageType(bytes);
    if (!coverType) return invalid("请选择有效的 JPG、PNG 或 WebP 图片。", "cover");
    coverKey = `projects/${encodeURIComponent(owner)}/${revision}`;
    const thumb = form.get("thumbnail");
    let small;
    if (thumb instanceof File && thumb.size) {
      if (thumb.size > thumbLimit) return invalid("缩略图过大。", "cover");
      small = new Uint8Array(await thumb.arrayBuffer());
      if (coverType !== "image/jpeg" || imageType(small) !== coverType) return invalid("缩略图格式错误。", "cover");
      coverKey += ".pair";
    }
    try {
      if (small) await env.BUCKET.put(coverKey + ".thumb", small, { httpMetadata: { contentType: coverType } });
      await env.BUCKET.put(coverKey, bytes, { httpMetadata: { contentType: coverType } });
    } catch {
      if (small) await removeCover(env.BUCKET, coverKey);
      return invalid("这次封面未能保存，请稍后重试。");
    }
  }

  const fields = [values.title, values.description, url || null, coverKey, coverType, Number(values.visible), revision, JSON.stringify(details)];
  if (project) {
    const result = await env.DB.prepare(`UPDATE projects SET title = ?, description = ?, url = ?, cover_key = ?,
      cover_type = ?, visible = ?, revision = ?, details = ? WHERE owner = ? AND id = ? AND revision = ?`)
      .bind(...fields, owner, project.id, project.revision).run();
    if (affected(result) !== 1) {
      if (replacing) await removeCover(env.BUCKET, coverKey);
      return invalid("作品已在其他页面更新，请重新打开后再编辑。");
    }
    if (replacing && project.cover_key) await removeCover(env.BUCKET, project.cover_key);
  } else {
    await env.DB.prepare(`INSERT INTO projects (title, description, url, cover_key, cover_type, visible, revision, details, owner)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(...fields, owner).run();
  }
  return redirect(workspace);
}

export async function handleProjects(request, env, owner, { document, message, redirect }) {
  const { pathname: path } = new URL(request.url);
  const read = request.method === "GET" || request.method === "HEAD";
  if (path === workspace && read) {
    const { results } = await env.DB.prepare("SELECT * FROM projects WHERE owner = ? ORDER BY id DESC").bind(owner).all();
    return listPage(results, document);
  }
  if (path === workspace + "new/") {
    return read ? editor(document, null) : save(request, env, owner, null, { document, redirect });
  }
  const match = /^\/workspace\/projects\/([1-9]\d*)\/(edit|visibility)\/$/.exec(path);
  if (!match || !Number.isSafeInteger(Number(match[1]))) return message(404, "作品不存在", "请从作品管理进入。");
  const project = await env.DB.prepare("SELECT * FROM projects WHERE owner = ? AND id = ?").bind(owner, Number(match[1])).first();
  if (!project) return message(404, "作品不存在", "请从作品管理进入。");
  if (match[2] === "edit") {
    return read ? editor(document, project) : save(request, env, owner, project, { document, redirect });
  }
  if (read) return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const form = await request.formData();
  const visible = form.get("visible");
  if (visible !== "0" && visible !== "1") return message(400, "无法更新展示状态", "请从作品管理重试。");
  const result = await env.DB.prepare("UPDATE projects SET visible = ?, revision = ? WHERE owner = ? AND id = ? AND revision = ?")
    .bind(Number(visible), crypto.randomUUID(), owner, project.id, form.get("revision")).run();
  return affected(result) === 1 ? redirect(workspace) : message(409, "作品已更新", "请重新打开作品管理后重试。");
}

export async function readCover(request, env, owner, id, visitorAccess = false) {
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  if (!owner) return new Response(null, { status: 401, headers });
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, HEAD" } });
  }
  if (!Number.isSafeInteger(id)) return new Response(null, { status: 404, headers });
  const project = await env.DB.prepare("SELECT cover_key, cover_type, revision, visible FROM projects WHERE owner = ? AND id = ?").bind(owner, id).first();
  if (!project?.cover_key || (visitorAccess && !project.visible)) return new Response(null, { status: 404, headers });
  const params = new URL(request.url).searchParams;
  if (params.has("v") && params.get("v") !== project.revision) {
    return new Response(null, { status: 404, headers });
  }
  const small = params.get("size") === "small" && hasThumbnail(project.cover_key);
  const key = project.cover_key + (small ? ".thumb" : "");
  const cover = request.method === "HEAD" ? await env.BUCKET.head(key) : await env.BUCKET.get(key);
  if (cover && params.has("v")) headers["Cache-Control"] = "private, max-age=31536000, immutable";
  return cover
    ? new Response(cover.body ?? null, { headers: { ...headers, "Content-Type": project.cover_type } })
    : new Response(null, { status: 404, headers });
}
