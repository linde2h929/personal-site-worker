import { escape } from "./markup.mjs";
import { readUploadForm } from "./uploads.mjs";

export const imageWidth = 640;
export const imageHeight = 865;
const inputMiB = 12;
const outputMiB = 1;
const outputLimit = outputMiB * 1024 * 1024;
const mediaPath = "/home-image/";
const uploadPath = "/workspace/settings/home-image/";
const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export function homeImageStatement(db, owner) {
  return db.prepare("SELECT version FROM home_images WHERE owner = ?").bind(owner);
}

export function homeImageUrl(version) {
  return version ? `${mediaPath}?v=${encodeURIComponent(version)}` : "/static/img/home-placeholder.svg";
}

export function homeImageEditor(version) {
  const dimensions = `width="${imageWidth}" height="${imageHeight}"`;
  return `<section class="panel editor-card home-image-settings" id="home-image" aria-labelledby="home-image-title">
    <h2 id="home-image-title">首页图片</h2>
    <home-image-editor data-input-mib="${inputMiB}" data-output-mib="${outputMiB}">
      <figure class="home-image-current"><img data-current-image src="${homeImageUrl(version)}" ${dimensions} alt="当前首页图片">
        <figcaption>当前图片</figcaption></figure>
      <form class="stack-form" action="${uploadPath}" method="post" enctype="multipart/form-data">
        <input type="hidden" name="version" value="${escape(version)}">
        <div class="form-field">
          <label for="home-image-file">选择新图片</label>
          <input id="home-image-file" type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" aria-describedby="home-image-help" disabled>
          <p id="home-image-help" class="item-meta">支持 JPG、PNG、WebP。建议 ${imageWidth} × ${imageHeight} 像素或更大，原图最多 ${inputMiB} MB、长边不超过 8192 像素、总像素不超过 2400 万。保存为 ${imageWidth} × ${imageHeight} 的 JPG，最多 ${outputMiB} MB。</p>
        </div>
        <div class="home-image-draft" data-image-draft hidden>
          <p id="crop-help" class="item-meta">拖动预览或使用方向键调整构图，再用滑杆缩放。</p>
          <canvas ${dimensions} tabindex="0" aria-label="首页图片裁剪预览" aria-describedby="crop-help"></canvas>
          <div class="form-field"><label for="home-image-zoom">缩放</label>
            <input id="home-image-zoom" type="range" min="1" max="3" step=".05" value="1"></div>
          <div class="form-actions"><button class="button primary-button" type="submit">保存首页图片</button>
            <button class="button soft-button" type="button" data-cancel-image>取消</button></div>
        </div>
        <p data-image-status class="workspace-notice" role="status" hidden></p>
      </form>
      <noscript><p class="item-meta">请启用 JavaScript 以裁剪和更换图片。</p></noscript>
    </home-image-editor>
  </section>`;
}

function key(owner, version) {
  return `home-images/${encodeURIComponent(owner)}/${version}.jpg`;
}

function reply(data, status) {
  return Response.json(data, { status, headers: privateHeaders });
}

export async function serveHomeImage(request, env, owner) {
  if (!owner) return new Response(null, { status: 401, headers: privateHeaders });
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { ...privateHeaders, Allow: "GET, HEAD" } });
  }
  const current = await homeImageStatement(env.DB, owner).first();
  if (!current || new URL(request.url).searchParams.get("v") !== current.version) {
    return new Response(null, { status: 404, headers: privateHeaders });
  }
  const pathname = key(owner, current.version);
  const image = request.method === "HEAD" ? await env.BUCKET.head(pathname) : await env.BUCKET.get(pathname);
  return image ? new Response(image.body ?? null, { headers: { ...privateHeaders, "Cache-Control": "private, max-age=31536000, immutable", "Content-Type": "image/jpeg" } })
    : new Response(null, { status: 404, headers: privateHeaders });
}

// Inspect the JPEG frame and preserve coding segments while dropping photo metadata.
export function sanitizeHomeImage(bytes) {
  if (bytes.length > outputLimit || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const segments = [bytes.subarray(0, 2)];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let frame = false;
  let scan = false;
  let offset = 2;
  while (offset + 1 < bytes.length) {
    const start = offset;
    if (bytes[offset++] !== 0xff) return null;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xd9) {
      return frame && scan && offset === bytes.length ? new Blob([...segments, bytes.subarray(start, offset)]) : null;
    }
    if (offset + 2 > bytes.length) return null;
    const size = view.getUint16(offset);
    const end = offset + size;
    if (size < 2 || end > bytes.length) return null;
    if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) {
      offset = end;
      continue;
    }
    if (marker === 0xc0 || marker === 0xc2) {
      if (frame || size < 8 || bytes[offset + 2] !== 8 || view.getUint16(offset + 3) !== imageHeight ||
          view.getUint16(offset + 5) !== imageWidth || ![1, 3].includes(bytes[offset + 7]) ||
          size !== 8 + bytes[offset + 7] * 3) return null;
      frame = true;
    } else if (![0xc4, 0xda, 0xdb, 0xdd].includes(marker)) {
      return null;
    }
    if (marker === 0xda) {
      const components = bytes[offset + 2];
      if (!frame || ![1, 2, 3].includes(components) || size !== 6 + components * 2) return null;
      scan = true;
      offset = end;
      while (offset + 1 < bytes.length) {
        if (bytes[offset] !== 0xff) { offset++; continue; }
        let next = offset + 1;
        while (bytes[next] === 0xff) next++;
        if (bytes[next] !== 0 && !(bytes[next] >= 0xd0 && bytes[next] <= 0xd7)) break;
        offset = next + 1;
      }
      if (offset === end) return null;
    } else {
      offset = end;
    }
    segments.push(bytes.subarray(start, offset));
  }
  return null;
}

async function removeImage(bucket, pathname) {
  try {
    await bucket.delete(pathname);
  } catch (error) {
    console.error("Home image cleanup failed", error?.name);
  }
}

export async function saveHomeImage(request, env, owner) {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { ...privateHeaders, Allow: "POST" } });
  let form;
  try {
    form = await readUploadForm(request, outputLimit + 16 * 1024);
  } catch {
    return reply({ error: "无法读取这次上传，请重试。" }, 422);
  }
  if (!form) return reply({ error: `裁剪图不能超过 ${outputMiB} MB。` }, 413);
  const file = form.get("image");
  const previous = form.get("version") || null;
  if (!(file instanceof File) || file.type !== "image/jpeg") {
    return reply({ error: "请先选择图片并完成裁剪。" }, 422);
  }
  if (file.size > outputLimit) return reply({ error: `裁剪图不能超过 ${outputMiB} MB。` }, 413);
  const clean = sanitizeHomeImage(new Uint8Array(await file.arrayBuffer()));
  if (!clean) return reply({ error: "裁剪图格式或尺寸无效，请重新选择图片。" }, 422);
  const current = await homeImageStatement(env.DB, owner).first();
  if ((current?.version ?? null) !== previous) {
    return reply({ error: "首页图片已在另一页面更新。请刷新站点设置后重试。" }, 409);
  }
  const version = crypto.randomUUID();
  const pathname = key(owner, version);
  try {
    await env.BUCKET.put(pathname, await clean.arrayBuffer(), { httpMetadata: { contentType: "image/jpeg" } });
  } catch {
    return reply({ error: "上传失败，当前图片已保留。请重试。" }, 503);
  }
  const result = await env.DB.prepare(`INSERT INTO home_images (owner, version) VALUES (?, ?)
    ON CONFLICT(owner) DO UPDATE SET version = excluded.version WHERE home_images.version = ?`)
    .bind(owner, version, previous).run();
  if (Number(result.meta?.changes ?? result.changes) !== 1) {
    await removeImage(env.BUCKET, pathname);
    return reply({ error: "首页图片已在另一页面更新。请刷新站点设置后重试。" }, 409);
  }
  if (previous) await removeImage(env.BUCKET, key(owner, previous));
  return reply({ version, url: homeImageUrl(version) }, 200);
}
