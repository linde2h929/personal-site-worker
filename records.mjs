import { webUrl } from "./markup.mjs";
import { editor, recordList, recordTarget } from "./record-pages.mjs";

const modules = {
  links: { table: "bookmarks", fields: ["name", "url"] },
  tasks: { table: "tasks", fields: ["title", "due_on"] },
};

function taskOrder() {
  return "ORDER BY due_on IS NULL, due_on ASC, id DESC";
}

export function pendingTasks(db, owner, limit) {
  return db.prepare(`SELECT id, title, due_on, completed, selection_key FROM tasks WHERE owner = ? AND completed = 0 ${taskOrder()} LIMIT ?`)
    .bind(owner, limit);
}

export function recentTasks(db, owner, limit) {
  return db.prepare(`SELECT id, title, due_on, completed, selection_key FROM tasks WHERE owner = ? AND completed = 1 AND completed_at IS NOT NULL
    ORDER BY completed_at DESC, id DESC LIMIT ?`).bind(owner, limit);
}

async function listRecords(db, owner, key, completed, document) {
  const task = key === "tasks";
  const { results } = task
    ? await db.prepare(`SELECT id, title, due_on, selection_key FROM tasks WHERE owner = ? AND completed = ? ${taskOrder()}`).bind(owner, Number(completed)).all()
    : await db.prepare("SELECT id, name, url, selection_key FROM bookmarks WHERE owner = ? ORDER BY name, id").bind(owner).all();
  return recordList(results, key, completed, document);
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

function changed(result) {
  return Number(result.meta?.changes ?? result.changes) === 1;
}

async function writeRecord(db, request, { key, action, owner, record, keepCompleted }, { document, message, redirect }) {
  const module = modules[key];
  const base = `/workspace/${key}/`;
  const completedPage = `${base}?status=completed`;
  const form = await request.formData().catch(() => null);
  if (!form) return message(400, "无效表单", "请刷新页面后重试。");
  const conflict = () => message(409, "记录已变更", "请刷新列表后重试。");
  // Treat selection_key as a revision. Rotate it in the same statement that
  // checks it, so stale forms and bulk selections cannot affect newer data.
  // IS also matches legacy NULL keys on the first update.
  if (record && form.get("record") !== recordTarget(key, record, action)) return conflict();
  const identity = "owner = ? AND id = ? AND selection_key IS ?";
  const bindings = record ? [owner, record.id, record.selection_key] : [];
  if (action === "delete") {
    const result = await db.prepare(`DELETE FROM ${module.table} WHERE ${identity}`).bind(...bindings).run();
    if (!changed(result)) return conflict();
    return redirect(record.completed ? completedPage : base);
  }
  if (action === "status") {
    const value = form.get("completed");
    if (value !== "0" && value !== "1") return message(400, "无效状态", "请选择有效的待办状态。");
    const result = await db.prepare(`UPDATE tasks SET completed = ?, completed_at = ?, selection_key = ? WHERE ${identity}`)
      .bind(Number(value), value === "1" ? new Date().toISOString() : null, crypto.randomUUID(), ...bindings).run();
    if (!changed(result)) return conflict();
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
    const result = await db.prepare(`UPDATE ${module.table} SET ${first} = ?, ${second} = ?, selection_key = ? WHERE ${identity}`)
      .bind(main, secondary || null, crypto.randomUUID(), ...bindings).run();
    if (!changed(result)) return conflict();
  }
  return redirect(record?.completed || keepCompleted ? completedPage : base);
}

async function deleteSelected(db, request, key, owner, completed, { message, redirect }) {
  const form = await request.formData().catch(() => null);
  if (!form) return message(400, "无效表单", "请刷新页面后重试。");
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

export async function handleRecords(request, db, owner, handlers) {
  const { document, message } = handlers;
  const url = new URL(request.url);
  const path = url.pathname;
  const read = request.method !== "POST";
  const completed = url.searchParams.get("status") === "completed";
  const bulk = /^\/workspace\/(links|tasks)\/bulk-delete\/$/.exec(path);
  if (bulk) {
    if (read) return new Response(null, { status: 405, headers: { Allow: "POST" } });
    return deleteSelected(db, request, bulk[1], owner, completed, handlers);
  }
  const match = /^\/workspace\/(links|tasks)\/(?:(new)\/|([1-9]\d*)\/(edit|delete|status)\/)?$/.exec(path);
  if (!match) return message(404, "页面不存在", "请从首页进入。");
  const [, key, newAction, rawId, itemAction] = match;
  const action = newAction || itemAction;
  if (!action && read) return listRecords(db, owner, key, completed, document);
  if (!action || (action === "status" && (read || key !== "tasks"))) {
    return new Response(null, { status: 405, headers: { Allow: action === "status" ? "POST" : "GET, HEAD" } });
  }
  const id = Number(rawId);
  const record = rawId && Number.isSafeInteger(id)
    ? await db.prepare(`SELECT * FROM ${modules[key].table} WHERE owner = ? AND id = ?`).bind(owner, id).first()
    : null;
  if (rawId && !record) return message(404, "记录不存在", "可以从工作台重新打开列表。");
  const keepCompleted = key === "tasks" && action === "new" && completed;
  if (read) return editor(document, key, action, record ?? {}, "", keepCompleted);
  return writeRecord(db, request, { key, action, owner, record, keepCompleted }, handlers);
}
