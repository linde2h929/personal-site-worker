import { escape } from "./markup.mjs";
import { readUploadForm } from "./uploads.mjs";
import { homeImageEditor, homeImageStatement } from "./home-image.mjs";
import { aboutData, aboutEditor, aboutStatement } from "./about.mjs";

export const defaultName = "示例站主";
const settingsPath = "/workspace/settings/";
const nameLimit = 32;

export async function readDisplayName(db, owner) {
  const row = await db.prepare("SELECT display_name FROM site_settings WHERE owner = ?").bind(owner).first();
  return row?.display_name ?? defaultName;
}

function settingsPage(document, value, problem, saved, imageVersion, about) {
  return document("站点设置", `
    <div class="workspace-heading"><h1>站点设置</h1></div>
    <section class="panel editor-card settings-card" aria-labelledby="display-name-title">
      <h2 id="display-name-title">显示名称</h2>
      <form action="${settingsPath}" method="post" enctype="multipart/form-data" class="stack-form" data-workspace-action data-workspace-settings>
        ${problem ? `<p class="errorlist" role="alert" data-workspace-problem>${problem}</p>` : ""}
        ${saved ? '<p class="workspace-notice" role="status">显示名称已保存。</p>' : ""}
        <div class="form-field"><label for="display-name">站点显示名称</label>
          <input name="display_name" id="display-name" value="${escape(value)}" required maxlength="${nameLimit}" aria-describedby="display-name-help">
          <p id="display-name-help" class="item-meta">用于个人主页、页头和页脚等位置。最多 ${nameLimit} 个字符。</p>
        </div>
        <div class="form-actions"><button type="submit" class="button primary-button">保存显示名称</button></div>
      </form>
    </section>${homeImageEditor(imageVersion)}${aboutEditor(about)}`, { privatePage: true, module: "settings", status: problem ? 422 : 200 });
}

export async function handleSettings(request, db, owner, name, document, redirect) {
  const version = (await homeImageStatement(db, owner).first())?.version;
  const about = aboutData(await aboutStatement(db, owner).first());
  if (request.method !== "POST") {
    const saved = new URL(request.url).searchParams.get("saved") === "1";
    return settingsPage(document, name, "", saved, version, about);
  }
  let form;
  try {
    form = await readUploadForm(request, 8192);
  } catch {
    return settingsPage(document, name, "无法读取显示名称，请重试。", false, version, about);
  }
  const raw = form?.get("display_name");
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value || value.length > nameLimit || /[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]/u.test(value)) {
    return settingsPage(document, value.slice(0, nameLimit), "请输入 1 到 32 个字符的单行显示名称。", false, version, about);
  }
  await db.prepare(`INSERT INTO site_settings (owner, display_name) VALUES (?, ?)
    ON CONFLICT(owner) DO UPDATE SET display_name = excluded.display_name`).bind(owner, value).run();
  return redirect(settingsPath + "?saved=1");
}
