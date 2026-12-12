export function escape(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

export function webUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const input = value.trim();
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(input) ? input : `https://${input}`);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

export function fieldError(invalid, help = "") {
  const ids = [help, invalid && "form-error"].filter(Boolean).join(" ");
  return (invalid ? ' aria-invalid="true"' : "") + (ids ? ` aria-describedby="${ids}"` : "");
}

export function formError(problem) {
  return problem ? `<p class="errorlist" id="form-error" tabindex="-1" role="alert" data-workspace-problem>${escape(problem)}</p>` : "";
}
