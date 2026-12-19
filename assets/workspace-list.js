import { focusWithoutScrolling, loadShortcutIcons } from "./page.js";

export function syncList(current, next) {
  const list = current.querySelector(".item-list");
  const nextList = next.querySelector(".item-list");
  const rows = new Map(Array.from(list.children, row => [row.dataset.recordId, row]));
  const focused = document.activeElement;
  const taskId = focused?.matches(".task-toggle") ? focused.closest("[data-record-id]")?.dataset.recordId : null;
  let cursor = list.firstElementChild;
  for (const incoming of Array.from(nextList.children)) {
    const existing = rows.get(incoming.dataset.recordId);
    const row = existing?.dataset.recordVersion === incoming.dataset.recordVersion ? existing : incoming;
    if (row !== cursor) list.insertBefore(row, cursor);
    cursor = row.nextElementSibling;
    if (row === existing) rows.delete(row.dataset.recordId);
  }
  for (const row of rows.values()) row.remove();
  list.hidden = nextList.hidden;
  loadShortcutIcons(current);
  current.querySelector(".list-empty").hidden = next.querySelector(".list-empty").hidden;
  const records = current.closest("[data-workspace-records]");
  if (records) updateBulkControls(records);
  if (focused && !focused.isConnected) {
    const updated = taskId ? Array.from(list.children).find(row => row.dataset.recordId === taskId) : null;
    focusWithoutScrolling(updated?.querySelector(".task-toggle") ?? current);
  }
}

function updateBulkControls(records) {
  const count = records.querySelectorAll(".bulk-pick:checked").length;
  records.querySelector("[data-bulk-count]").textContent = `已选 ${count} 项`;
  records.querySelector("[data-bulk-open]").disabled = count === 0;
  records.querySelector("[data-bulk-toggle]").disabled = !records.querySelector(".bulk-pick");
  return count;
}

function setBulkMode(records, enabled) {
  records.toggleAttribute("data-bulk-mode", enabled);
  const toggle = records.querySelector("[data-bulk-toggle]");
  toggle.textContent = enabled ? "取消多选" : "批量删除";
  toggle.setAttribute("aria-expanded", String(enabled));
  records.querySelector("#bulk-controls").hidden = !enabled;
  if (!enabled) {
    for (const input of records.querySelectorAll(".bulk-pick:checked")) input.checked = false;
  }
  updateBulkControls(records);
}

export function closeBulkDialog(dialog) {
  const records = dialog.closest("[data-workspace-records]");
  dialog.close();
  setBulkMode(records, false);
  focusWithoutScrolling(records.querySelector("[data-bulk-toggle]:not(:disabled)") ??
    records.querySelector("[data-workspace-list]"));
}

document.addEventListener("change", event => {
  if (event.target instanceof HTMLInputElement && event.target.matches(".bulk-pick")) {
    updateBulkControls(event.target.closest("[data-workspace-records]"));
  }
});

document.addEventListener("cancel", event => {
  if (event.target instanceof HTMLDialogElement &&
      event.target.querySelector("[data-bulk-delete][aria-busy=true]")) event.preventDefault();
}, true);

document.addEventListener("click", event => {
  if (event.defaultPrevented || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  if (!(event.target instanceof Element)) return;
  const bulkButton = event.target.closest("[data-bulk-toggle], [data-bulk-open], [data-bulk-close]");
  if (!bulkButton) return;
  const records = bulkButton.closest("[data-workspace-records]");
  const dialog = records.querySelector("dialog");
  if (bulkButton.hasAttribute("data-bulk-toggle")) {
    setBulkMode(records, !records.hasAttribute("data-bulk-mode"));
  } else if (bulkButton.hasAttribute("data-bulk-open")) {
    const count = updateBulkControls(records);
    if (count) {
      dialog.querySelector("[data-workspace-problem]")?.remove();
      dialog.querySelector("[data-bulk-confirmation]").textContent = `将删除选中的 ${count} 项。此操作无法撤销。`;
      dialog.showModal();
    }
  } else if (!dialog.querySelector("[aria-busy=true]")) {
    dialog.close();
  }
});
