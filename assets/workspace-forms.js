import { localPage, readPage } from "./page.js";
import { prepareCover } from "./project-cover.js";
import { closeBulkDialog } from "./workspace-list.js";

export function formProblem(form, details, field) {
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

export async function submitWorkspace(form, button, stillHere, applyMutation) {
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
    const response = await fetch(form.action, {
      method: "POST", body: form.enctype === "multipart/form-data" ? fields : new URLSearchParams(fields),
      mode: "same-origin", credentials: "same-origin", cache: "no-store",
    });
    if (!stillHere()) return;
    if (response.status === 409 && form.elements.namedItem("record")) {
      formProblem(form, "这条记录已变更，请刷新列表后重试。");
      return;
    }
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
      if (dialog?.isConnected) closeBulkDialog(dialog);
    }
  } catch {
    if (stillHere()) formProblem(form, "暂时无法确认操作结果，请先查看列表再决定是否重试。");
  } finally {
    form.removeAttribute("aria-busy");
  }
}
