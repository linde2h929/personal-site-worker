import { PDFDocument } from "pdf-lib";
import { readUploadForm } from "./uploads.mjs";

const limit = 8 * 1024 * 1024;
const formLimit = limit + 64 * 1024;
const pagePath = "/resume/";
const uploadPath = "/resume/upload/";
const filePath = "/resume/document.pdf";

export function isResumePath(path) {
  return [pagePath, uploadPath, filePath].includes(path);
}

function resumePage(document, current, problem, status) {
  const upload = current ? "更换 PDF" : "上传 PDF";
  return document("简历", `
    <section class="resume wrap" aria-labelledby="resume-title">
      <div class="workspace-heading with-action">
        <div><h1 id="resume-title">简历</h1></div>
        <div class="resume-actions">
          <form action="${uploadPath}" method="post" enctype="multipart/form-data" data-resume-upload>
            <label class="button ${current ? "outline-button" : "primary-button"} resume-file">
              <span>${upload}</span>
              <input type="file" name="resume" accept="application/pdf,.pdf" required${problem ? ' aria-invalid="true" aria-describedby="resume-error"' : ""}>
            </label>
            <span class="resume-upload-status" role="status"></span>
            <noscript><button type="submit" class="button primary-button">提交 PDF</button></noscript>
          </form>
          ${current ? `<a class="button primary-button" href="${filePath}?download=1" download>下载 PDF</a>` : ""}
        </div>
      </div>
      ${problem ? `<p id="resume-error" tabindex="-1" class="resume-error" role="alert">${problem}</p>` : ""}
      ${current ? `<resume-preview class="resume-preview" data-url="${filePath}">
        <p class="resume-note" data-preview-status role="status" hidden>正在加载简历…</p>
        <div class="resume-pages" data-preview-pages></div>
        <noscript><p class="resume-note">可以打开 PDF 或下载原文件。</p><a href="${filePath}" target="_blank" rel="noopener noreferrer">打开 PDF</a></noscript>
      </resume-preview>` : `<div class="panel resume-empty">
        <h2>上传简历 PDF</h2><p>从设备中选择一份不超过 8 MB 的 PDF，上传后会在这里显示。</p>
      </div>`}
    </section>`, { status, resume: true });
}

async function validatePdf(bytes) {
  const signature = new TextDecoder().decode(bytes.slice(0, 8));
  if (!/^%PDF-[12]\.[0-9]/.test(signature)) return false;
  const tail = new TextDecoder().decode(bytes.slice(-2048));
  if (!/%%EOF\s*$/.test(tail)) return false;
  const parsed = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
  return parsed.getPageCount() > 0;
}

export async function handleResume(request, env, { document, message, redirect }, owner, allowed) {
  const url = new URL(request.url);
  if (!owner) {
    return message(401, "登录以查看简历", "请使用你的 ChatGPT 账号登录。", "/signin-with-chatgpt?return_to=%2Fresume%2F");
  }
  if (!allowed) {
    return message(403, "无法访问简历", "请使用站主账号访问。");
  }
  const bucket = env.BUCKET;
  if (!bucket) return message(503, "简历暂不可用", "站点存储暂时无法连接。");

  // Sites grants access to the owner. The scoped key also keeps other account IDs
  // from reading or replacing this owner's file if the Site's audience changes.
  const key = `resume/${encodeURIComponent(owner)}/current.pdf`;
  const page = async (error = "", status = 200) =>
    resumePage(document, await bucket.head(key), error, status);
  const read = request.method === "GET" || request.method === "HEAD";

  try {
    if (read && url.pathname === pagePath) return await page();
    if (read && url.pathname === filePath) {
      const file = request.method === "HEAD" ? await bucket.head(key) : await bucket.get(key);
      if (!file) return message(404, "暂无简历 PDF", "你可以在简历页上传。", pagePath);
      const disposition = url.searchParams.has("download") ? "attachment" : "inline";
      return new Response(file.body ?? null, {
        headers: {
          "Content-Type": "application/pdf", "Content-Length": String(file.size),
          "Content-Disposition": `${disposition}; filename="resume.pdf"`,
          "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        },
      });
    }
    if (url.pathname !== uploadPath || request.method !== "POST") {
      return new Response(null, { status: 405, headers: { Allow: url.pathname === uploadPath ? "POST" : "GET, HEAD" } });
    }
    if (request.headers.get("Origin") !== url.origin) {
      return message(403, "请求来源无效", "请从简历页重新上传。");
    }

    let bytes;
    try {
      const form = await readUploadForm(request, formLimit);
      const sizeError = "请选择不超过 8 MB 的 PDF。";
      if (!form) return await page(sizeError, 413);
      const file = form.get("resume");
      if (!(file instanceof File) || !file.size) return await page("请选择一个 PDF 文件。", 422);
      if (file.size > limit) return await page(sizeError, 413);
      bytes = new Uint8Array(await file.arrayBuffer());
      if (!await validatePdf(bytes)) throw new Error("Invalid PDF");
    } catch {
      return await page("这个文件无法作为 PDF 打开。请选择可打开且未加密的 PDF。", 422);
    }

    try {
      await bucket.put(key, bytes, { httpMetadata: { contentType: "application/pdf" } });
    } catch {
      return await page("这次上传未保存，请稍后重试。", 503);
    }
    return redirect(pagePath);
  } catch (error) {
    console.error("Resume storage operation failed", error?.name);
    return message(503, "简历暂不可用", "请稍后重试。");
  }
}
