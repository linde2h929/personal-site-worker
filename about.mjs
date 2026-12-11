import { escape } from "./markup.mjs";

export const introLimit = 2000;
const titleLimit = 80;
const bodyLimit = 800;
const cardLimit = 12;

export const defaultAbout = {
  intro: "欢迎来到示例主页。你可以在工作台填写自己的介绍。",
  cards: [],
  revision: "",
};

export function aboutStatement(db, owner) {
  return db.prepare("SELECT intro, cards, revision FROM about_settings WHERE owner = ?").bind(owner);
}

function compactLines(text) {
  return text.split(/\r\n?|\n/).filter(line => line.trim()).join("\n");
}

export function aboutData(row) {
  return row ? {
    ...row,
    intro: compactLines(row.intro),
    cards: JSON.parse(row.cards).map(card => ({ ...card, body: compactLines(card.body) })),
  } : defaultAbout;
}

export function aboutSection({ intro, cards }) {
  const arrow = (step, label, path) => `<button type="button" data-step="${step}" aria-label="${label}" aria-controls="life-slides">
    <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="${path}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
    </svg></button>`;
  return `<section class="about wrap${cards.length ? "" : " about-solo"}" id="about" aria-labelledby="about-title">
    <div class="about-copy"><h2 id="about-title">关于我</h2>${intro ? `<p>${escape(intro)}</p>` : ""}</div>
    ${cards.length ? `<life-carousel class="life-carousel" role="region" aria-label="生活卡片">
      <div class="life-slides" id="life-slides">${cards.map((card, i) => `<article class="life-slide"${i ? ' aria-hidden="true" inert' : ''}>
        <h3>${escape(card.title)}</h3><p>${escape(card.body)}</p></article>`).join("")}</div>
      ${cards.length > 1 ? `<div class="life-controls" hidden>
        ${arrow(-1, "上一张", "M10 4 6 8l4 4")}
        <div class="life-dots">${cards.map((_, i) => `<button type="button" data-slide="${i}" aria-label="第 ${i + 1} 张"${i ? "" : ' aria-current="true"'}></button>`).join("")}</div>
        ${arrow(1, "下一张", "m6 4 4 4-4 4")}
        <span class="sr-only" aria-live="polite" aria-atomic="true" data-life-status></span>
      </div>` : ""}
    </life-carousel>` : ""}
  </section>`;
}

function cardFields(card = { title: "", body: "" }) {
  return `<fieldset class="about-card-fields"><legend>生活卡片</legend>
    <label>标题<input name="title" required maxlength="${titleLimit}" value="${escape(card.title)}"></label>
    <label>正文<textarea name="body" rows="3" maxlength="${bodyLimit}">\n${escape(card.body)}</textarea></label>
    <div class="about-card-actions">
      <button class="button soft-button" type="button" data-order="-1">上移</button>
      <button class="button soft-button" type="button" data-order="1">下移</button>
      <button class="button soft-button" type="button" data-remove-card>删除卡片</button>
    </div></fieldset>`;
}

export function aboutEditor({ intro, cards, revision }) {
  return `<section class="panel editor-card about-settings" id="about-settings" aria-labelledby="about-settings-title">
    <h2 id="about-settings-title">关于我</h2>
    <about-editor data-card-limit="${cardLimit}">
      <form class="stack-form" method="post" action="/workspace/settings/about/">
        <input type="hidden" name="revision" value="${escape(revision)}">
        <div class="form-field"><label for="about-intro">自我介绍</label>
          <textarea id="about-intro" name="intro" rows="5" maxlength="${introLimit}">\n${escape(intro)}</textarea></div>
        <details data-intro-preview><summary>预览介绍</summary><p class="about-preview"></p></details>
        <h3>生活卡片</h3>
        <p class="item-meta">按下方顺序在首页显示。新增、编辑、删除和排序都在保存后生效。</p>
        <div class="about-rows" data-about-rows>${cards.map(cardFields).join("")}</div>
        <details data-card-templates><summary>新建卡片</summary>
          <div class="about-card-actions">${["最近在做", "课外的我／兴趣爱好", "最近在听", "空白自定义"].map((title, i) =>
            `<button class="button soft-button" type="button" data-template="${i === 3 ? "" : title}">${title}</button>`).join("")}</div>
        </details>
        <template>${cardFields()}</template>
        <div class="form-actions"><button class="button primary-button" type="submit" disabled>保存关于我</button>
          <button class="button soft-button" type="button" data-reset-about>取消修改</button></div>
        <p class="workspace-notice" role="status" data-about-status></p>
      </form>
    </about-editor>
  </section>`;
}

function reply(data, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function saveAbout(request, db, owner) {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST", "Cache-Control": "private, no-store" } });
  let input;
  try {
    if (!request.headers.get("content-type")?.startsWith("application/json") || !request.body) throw new Error();
    const chunks = [];
    const reader = request.body.getReader();
    let size = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 96 * 1024) { await reader.cancel(); return reply({ error: "提交的内容太长。" }, 413); }
      chunks.push(value);
    }
    input = JSON.parse(await new Blob(chunks).text());
  } catch {
    return reply({ error: "无法读取修改，请重试。" }, 422);
  }
  const valid = (value, limit) => typeof value === "string" && value.length <= limit && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value);
  if (!valid(input?.intro, introLimit) || !valid(input.revision, 36) ||
      !Array.isArray(input.cards) || input.cards.length > cardLimit ||
      input.cards.some(card => !valid(card?.title, titleLimit) || !card.title.trim() || /[\r\n]/.test(card.title) || !valid(card.body, bodyLimit))) {
    return reply({ error: "请检查卡片标题、正文长度与卡片数量。" }, 422);
  }
  const revision = crypto.randomUUID();
  const intro = compactLines(input.intro);
  const cards = input.cards.map(card => ({ title: card.title.trim(), body: compactLines(card.body) }));
  const result = await db.prepare(`INSERT INTO about_settings (owner, intro, cards, revision)
    SELECT ?, ?, ?, ? WHERE ? = '' OR EXISTS (SELECT 1 FROM about_settings WHERE owner = ?)
    ON CONFLICT(owner) DO UPDATE SET intro = excluded.intro, cards = excluded.cards, revision = excluded.revision
    WHERE about_settings.revision = ?`)
    .bind(owner, intro, JSON.stringify(cards), revision, input.revision, owner, input.revision).run();
  if (Number(result.meta?.changes ?? result.changes) !== 1) return reply({ error: "内容已在另一页面修改。请先保留草稿，再刷新设置页。" }, 409);
  return reply({ intro, cards, revision });
}
