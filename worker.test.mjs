import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import worker from "./worker.mjs";

const migrations = new URL("./drizzle/", import.meta.url);
const schema = readdirSync(migrations).filter(name => name.endsWith(".sql")).sort()
  .map(name => readFileSync(new URL(name, migrations), "utf8")).join("\n");
const origin = "https://site.example";

function setup(siteOwnerId = "owner") {
  const database = new DatabaseSync(":memory:");
  database.exec(schema);
  const env = {
    SITE_OWNER_ID: siteOwnerId,
    DB: {
      prepare(sql) {
        const statement = database.prepare(sql);
        return { bind: (...args) => ({
          all: async () => ({ results: statement.all(...args) }),
          first: async () => statement.get(...args) ?? null,
          run: async () => statement.run(...args),
        }) };
      },
      batch: statements => Promise.all(statements.map(statement => statement.all())),
    },
  };
  const call = (path, owner, values, from = origin) => worker.fetch(new Request(origin + path, {
    method: values ? "POST" : "GET",
    headers: {
      ...(owner ? { "oai-authenticated-user-id": owner } : {}),
      ...(values ? { Origin: from } : {}),
    },
    body: values instanceof FormData ? values : values ? new URLSearchParams(values) : undefined,
  }), env);
  return { env, call, database };
}

test("home, sign-in, account and origin checks", async () => {
  const { env, call } = setup();
  assert.match(await (await call("/")).text(), /示例站主/);
  assert.equal((await call("/workspace/")).status, 401);
  delete env.SITE_OWNER_ID;
  const denied = await call("/workspace/", "owner");
  assert.equal(denied.status, 403);
  assert.match(await denied.text(), /工作台仅供站主管理/);
  env.SITE_OWNER_ID = "owner";
  assert.equal((await call("/workspace/tasks/new/", "owner", { title: "no" }, "https://elsewhere.example")).status, 403);
  const dashboard = await call("/workspace/", "owner");
  assert.equal(dashboard.status, 200);
  const overview = await dashboard.text();
  assert.doesNotMatch(overview, /维护首页展示的作品/);
  assert.match(overview, /href="\/workspace\/projects\/">管理作品/);
  assert.match(overview, /href="\/workspace\/projects\/new\/">添加作品/);
  assert.doesNotMatch(overview, /常用入口和手头的事/);
  for (const [route, title, description, empty] of [
    ["links", "常用导航", "把常用网站收在这里", "还没有常用链接"],
    ["tasks", "待办清单", "记下接下来要做的事", "目前没有未完成的待办"],
    ["projects", "作品管理", "管理首页展示的作品", "还没有添加作品"],
  ]) {
    const page = await (await call(`/workspace/${route}/`, "owner")).text();
    assert.ok(page.includes(`<h1>${title}</h1>`));
    assert.ok(!page.includes(description));
    assert.ok(page.includes(empty));
  }
  assert.equal((await call("/workspace/", "visitor")).status, 403);
});

test("home summaries are limited, sorted, owner-scoped and private", async () => {
  const { call, database } = setup();
  database.exec(`
    INSERT INTO tasks (owner, title, due_on, completed) VALUES
      ('owner', 'Later sample', '2099-12-01', 0), ('owner', 'No date sample', NULL, 0),
      ('owner', 'First sample', '2000-01-01', 0), ('owner', 'Second sample', '2099-01-01', 0),
      ('owner', 'Completed sample', '2001-01-01', 1), ('visitor', 'Other account sample', '2000-01-01', 0);
  `);
  const insert = database.prepare("INSERT INTO bookmarks (owner, name, url) VALUES ('owner', ?, ?)");
  for (let i = 7; i > 0; i--) {
    const urls = ["https://example.org/sample/1?private=yes", "http://example.org/sample/2",
      "https://router.local/sample/3", "https://192.168.0.1/sample/4", "https://example.org:8443/sample/5"];
    insert.run("Link sample " + i, urls[i - 1] ?? "https://example.org/sample/" + i);
  }
  const response = await call("/", "owner");
  const html = await response.text();
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.ok(html.indexOf("First sample") < html.indexOf("Second sample"));
  assert.ok(html.indexOf("Second sample") < html.indexOf("Later sample"));
  assert.doesNotMatch(html, /No date sample|Completed sample|Other account sample|Link sample 7/);
  assert.equal(Array.from(html.matchAll(/target="_blank" rel="noopener noreferrer" title="Link sample \d"/g)).length, 6);
  assert.deepEqual(Array.from(html.matchAll(/data-shortcut-icon="([^"]+)"/g), match => match[1]), [
    "https://example.org/favicon.ico", "https://example.org/favicon.ico",
  ]);
  assert.equal(Array.from(html.matchAll(/class="shortcut-name">Link sample \d</g)).length, 6);
  assert.doesNotMatch(html, />https:\/\/example.org/);
  for (const owner of [null, "visitor"]) {
    const publicHome = await call("/", owner);
    assert.equal(publicHome.headers.get("cache-control"), "private, no-store");
    assert.doesNotMatch(await publicHome.text(), /sample|添加第一个作品|查看全部待办|管理导航/);
  }
});

test("owner setting retains default, escapes markup and appears across pages after saving", async () => {
  const { env, call, database } = setup();
  env.BUCKET = { head: async () => null };
  const route = "/workspace/settings/";
  const form = new FormData();
  form.set("display_name", "  新名称 <b>示例</b>  ");
  assert.match(await (await call(route, "owner")).text(), /value="示例站主"/);
  assert.equal((await call(route, null, form)).status, 401);
  assert.equal((await call(route, "visitor", form)).status, 403);
  assert.equal((await call(route, "owner", form, "https://unrelated.example")).status, 403);
  assert.equal(database.prepare("SELECT count(*) AS n FROM site_settings").get().n, 0);
  assert.equal((await call(route, "owner", form)).headers.get("location"), route + "?saved=1");
  for (const path of ["/", "/resume/", "/workspace/", "/workspace/tasks/", "/workspace/projects/", route]) {
    const html = await (await call(path, "owner")).text();
    assert.match(html, /<title>[^<]+ · 新名称 &lt;b&gt;示例&lt;\/b&gt;<\/title>/);
    assert.match(html, /class="brand-name">新名称 &lt;b&gt;示例&lt;\/b&gt;</);
    assert.doesNotMatch(html, /<b>示例<\/b>/);
    if (path === "/") assert.match(html, /src="\/static\/img\/home-placeholder\.svg"[^>]+alt=""/);
  }
  assert.doesNotMatch(await (await call("/")).text(), /新名称/);
  for (const invalid of [" ", "超".repeat(33), "换\n行"]) {
    form.set("display_name", invalid);
    assert.equal((await call(route, "owner", form)).status, 422);
  }
  assert.equal(database.prepare("SELECT display_name FROM site_settings").get().display_name, "新名称 <b>示例</b>");
});

test("projects retain the previous cover on failure and never expose other owners' records", async () => {
  const { env, call, database } = setup("a");
  const files = new Map();
  let failWriting = false;
  env.BUCKET = {
    put: async (key, bytes) => {
      if (failWriting) throw new Error("Test R2 failure");
      files.set(key, bytes);
    },
    get: async key => files.has(key) ? { body: files.get(key) } : null,
    delete: async key => files.delete(key),
  };
  const base = "/workspace/projects/";
  const cover = "/projects/1/cover/";
  const form = new FormData();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jYioAAAAASUVORK5CYII=", "base64");
  form.set("title", "隔离作品");
  form.set("description", "示例简介");
  form.set("visible", "1");
  form.set("cover", new Blob([png], { type: "image/png" }), "cover.png");
  assert.match(await (await call("/", "a")).text(), /添加第一个作品/);
  assert.equal((await call(base + "new/", null, form)).status, 401);
  assert.equal((await call(base + "new/", "a", form)).headers.get("location"), base);
  const first = database.prepare("SELECT * FROM projects WHERE id = 1").get();
  assert.match(await (await call("/", "a")).text(), /隔离作品/);
  env.SITE_OWNER_ID = "b";
  assert.doesNotMatch(await (await call("/", "b")).text(), /隔离作品/);
  assert.equal((await call(cover)).status, 401);
  assert.equal((await call(cover, "b")).status, 404);
  assert.equal((await call(base + "1/edit/", "b", form)).status, 404);
  env.SITE_OWNER_ID = "a";
  const versioned = await call(cover + "?v=" + first.revision, "a");
  assert.equal(versioned.headers.get("cache-control"), "private, max-age=31536000, immutable");
  assert.equal((await call(cover + "?v=stale", "a")).status, 404);
  const image = await call(cover, "a");
  assert.equal(image.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
  form.set("revision", first.revision);
  form.set("title", "改过的作品");
  failWriting = true;
  assert.equal((await call(base + "1/edit/", "a", form)).status, 422);
  assert.equal(database.prepare("SELECT title FROM projects WHERE id = 1").get().title, "隔离作品");
  assert.ok(files.has(first.cover_key));
  failWriting = false;
  assert.equal((await call(base + "1/edit/", "a", form)).status, 303);
  assert.ok(!files.has(first.cover_key));
  assert.equal((await call(base + "1/visibility/", "a", { visible: "0", revision: first.revision })).status, 409);
  const revision = () => database.prepare("SELECT revision FROM projects WHERE id = 1").get().revision;
  assert.equal((await call(base + "1/visibility/", "a", { visible: "0", revision: revision() })).status, 303);
  assert.doesNotMatch(await (await call("/", "a")).text(), /改过的作品/);
  assert.match(await (await call(base, "a")).text(), /改过的作品.*\s+.*已下架/);
  assert.equal((await call(base + "1/visibility/", "a", { visible: "1", revision: revision() })).status, 303);
  assert.match(await (await call("/", "a")).text(), /改过的作品/);
});

test("project details keep the same record and respect owner and visibility", async () => {
  const { env, call, database } = setup();
  env.BUCKET = { get: async () => ({ body: "isolated cover" }), head: async () => ({}) };
  const { id } = database.prepare(`INSERT INTO projects
    (owner, title, description, url, cover_key, cover_type, revision)
    VALUES ('owner', '旧作品', '旧简介', 'https://example.org/', 'fixture', 'image/png', 'old')
    RETURNING id`).get();
  const detail = `/projects/${id}/`;
  const cover = detail + "cover/";
  const edit = `/workspace/projects/${id}/edit/`;
  const home = await (await call("/", "owner")).text();
  assert.ok(home.includes(`href="${detail}"`));
  const old = await (await call(detail, "owner")).text();
  assert.match(old, /name="robots" content="noindex"/);
  assert.doesNotMatch(old, /<meta (?:name="description"|property="og:)/);
  assert.match(old, /<h1>旧作品<\/h1>.*\s+.*旧简介/);
  assert.match(old, /href="\/#projects">返回我的作品/);
  assert.doesNotMatch(old, /<h2>背景|<h2>我做了什么|<h2>结果|源码链接|演示链接/);

  const updates = {
    revision: "old", title: "旧作品", description: "旧简介", url: "https://example.org/", visible: "1",
    background: "背景示例\n<b>文字</b>", contribution: "实际做法", result: "实际结果",
    demo: "demo.example.org", source: "https://example.org/code",
  };
  const save = overrides => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ ...updates, ...overrides })) form.set(key, value);
    return call(edit, "owner", form);
  };
  assert.equal((await save({ demo: "javascript:alert(1)" })).status, 422);
  assert.equal((await save()).status, 303);
  assert.equal(database.prepare("SELECT count(*) AS n FROM projects").get().n, 1);
  const updated = await call(detail, "owner");
  assert.equal(updated.headers.get("cache-control"), "private, no-store");
  const html = await updated.text();
  assert.match(html, /背景示例\r?\n&lt;b&gt;文字&lt;\/b&gt;/);
  assert.match(html, /实际做法/);
  assert.match(html, /实际结果/);
  assert.match(html, /href="https:\/\/demo\.example\.org\//);
  assert.match(html, /href="https:\/\/example\.org\/code"/);
  assert.doesNotMatch(await (await call("/", "owner")).text(), /背景示例|实际做法|实际结果/);
  for (const account of [undefined, "visitor"]) {
    const blocked = await call(detail, account);
    assert.equal(blocked.status, account ? 403 : 401);
    const denied = await blocked.text();
    assert.match(denied, /name="robots" content="noindex"/);
    assert.doesNotMatch(denied, /旧作品|实际结果|property="og:/);
    assert.equal((await call(cover, account)).status, 401);
  }
  const revision = () => database.prepare("SELECT revision FROM projects").get().revision;
  assert.equal((await save({ background: "", revision: revision() })).status, 303);
  assert.doesNotMatch(await (await call(detail, "owner")).text(), /<h2>背景/);
  const visibility = `/workspace/projects/${id}/visibility/`;
  assert.equal((await call(visibility, "owner", { visible: "0", revision: revision() })).status, 303);
  assert.equal((await call(detail, "owner")).status, 404);
  assert.doesNotMatch(await (await call("/", "owner")).text(), /旧作品/);
  assert.equal((await call(cover, "visitor")).status, 401);
  assert.equal((await call(cover, "owner")).status, 200);
  assert.equal((await call(visibility, "owner", { visible: "1", revision: revision() })).status, 303);
  assert.match(await (await call(detail, "owner")).text(), /实际结果/);
});

async function target(call, path, owner = "a") {
  const html = await (await call(path, owner)).text();
  const match = html.match(/name="record" value="([^"]+)"/);
  assert.ok(match, path);
  return match[1];
}

test("link add, edit, escaping, record ownership and deletion", async () => {
  const { env, call } = setup("a");
  const path = "/workspace/links/";
  assert.equal((await call(path + "new/", "a", { name: "bad", url: "javascript:alert(1)" })).status, 422);
  assert.equal((await call(path + "new/", "a", { name: "<学>", url: "docs.example" })).status, 303);
  assert.match(await (await call(path, "a")).text(), /&lt;学&gt;/);
  env.SITE_OWNER_ID = "b";
  assert.doesNotMatch(await (await call(path, "b")).text(), /docs\.example/);
  assert.equal((await call(path + "1/edit/", "b", { name: "x", url: "a.example" })).status, 404);
  env.SITE_OWNER_ID = "a";
  assert.equal((await call(path + "1/edit/", "a", { record: await target(call, path + "1/edit/"), name: "文档", url: "a.example" })).status, 303);
  assert.match(await (await call("/workspace/", "a")).text(), /文档/);
  assert.equal((await call(path + "1/delete/", "a", { record: await target(call, path + "1/delete/") })).status, 303);
  assert.doesNotMatch(await (await call(path, "a")).text(), /a\.example/);
});

test("task order, completion, reopening, update and deletion", async () => {
  const { call } = setup("a");
  const path = "/workspace/tasks/";
  assert.equal((await call(path + "new/", "a", { title: "No date" })).status, 303);
  assert.equal((await call(path + "new/", "a", { title: "Invalid", due_on: "2026-02-30" })).status, 422);
  assert.equal((await call(path + "new/", "a", { title: "Dated", due_on: "2026-12-09" })).status, 303);
  const list = await (await call(path, "a")).text();
  assert.ok(list.indexOf("Dated") < list.indexOf("No date"));
  assert.equal((await call(path + "2/status/", "a")).status, 405);
  assert.equal((await call(path + "2/status/", "a", { record: await target(call, path), completed: "1" })).status, 303);
  assert.doesNotMatch(await (await call(path, "a")).text(), /Dated/);
  assert.match(await (await call(path + "?status=completed", "a")).text(), /Dated/);
  assert.equal((await call(path + "2/status/", "a", { record: await target(call, path + "?status=completed"), completed: "0" })).status, 303);
  assert.equal((await call(path + "2/edit/", "a", { record: await target(call, path + "2/edit/"), title: "Updated" })).status, 303);
  assert.match(await (await call(path, "a")).text(), /Updated/);
  assert.equal((await call(path + "2/delete/", "a", { record: await target(call, path + "2/delete/") })).status, 303);
  assert.doesNotMatch(await (await call(path, "a")).text(), /Updated/);
});

test("task completion and undo are shared by home, overview and full list", async () => {
  const { call } = setup();
  const item = "待办同步夹具";
  const state = "/workspace/tasks/1/status/";
  assert.equal((await call("/workspace/tasks/new/", "owner", { title: item })).status, 303);
  assert.equal((await call(state + "?from=home", "visitor", { completed: "1" })).status, 403);
  const complete = new RegExp("aria-label=\"完成 " + item);
  const undo = new RegExp("aria-label=\"重新打开 " + item);
  for (const [source, page] of [["home", "/"], ["overview", "/workspace/"]]) {
    assert.match(await (await call(page, "owner")).text(), complete);
    assert.equal((await call(state + "?from=" + source, "owner", { record: await target(call, page, "owner"), completed: "1" })).headers.get("location"), page);
    for (const path of ["/", "/workspace/", "/workspace/tasks/?status=completed"]) {
      assert.match(await (await call(path, "owner")).text(), undo);
    }
    assert.doesNotMatch(await (await call("/workspace/tasks/", "owner")).text(), complete);
    assert.equal((await call(state + "?from=" + source, "owner", { record: await target(call, page, "owner"), completed: "0" })).headers.get("location"), page);
    for (const path of ["/", "/workspace/", "/workspace/tasks/"]) {
      assert.match(await (await call(path, "owner")).text(), complete);
    }
  }
});

test("old task and bookmark forms cannot write to a replacement with a recycled id", async () => {
  for (const [key, table, original, replacement] of [
    ["tasks", "tasks", { title: "old" }, { title: "new" }],
    ["links", "bookmarks", { name: "old", url: "old.example" }, { name: "new", url: "new.example" }],
  ]) {
    const { call, database, env } = setup("a");
    const base = `/workspace/${key}/`;
    const post = (path, fields) => call(base + path, "a", fields);
    await post("new/", original);
    const edit = await target(call, base + "1/edit/");
    const remove = await target(call, base + "1/delete/");
    const toggle = key === "tasks" && await target(call, base);
    const empty = new Request(origin + base + "1/delete/", {
      method: "POST", headers: { Origin: origin, "oai-authenticated-user-id": "a" },
    });
    assert.equal((await worker.fetch(empty, env)).status, 400);
    assert.equal((await post("1/delete/", {})).status, 409);
    assert.equal((await post("1/delete/", { record: edit })).status, 409);
    assert.equal((await post("1/delete/", { record: remove })).status, 303);
    assert.equal((await post("new/", replacement)).status, 303);
    const read = () => database.prepare(`SELECT * FROM ${table} WHERE id = 1`).get();
    const current = read();
    assert.ok(current);
    assert.equal((await post("1/delete/", { record: remove })).status, 409);
    assert.equal((await post("1/edit/", { ...original, record: edit })).status, 409);
    if (toggle) assert.equal((await post("1/status/", { record: toggle, completed: "1" })).status, 409);
    assert.deepEqual(read(), current);
  }
});

test("an intervening edit protects updated tasks and links from stale single and bulk actions", async () => {
  for (const [key, table, original, update] of [
    ["tasks", "tasks", { title: "before" }, { title: "after" }],
    ["links", "bookmarks", { name: "link", url: "before.example" }, { name: "link", url: "after.example" }],
  ]) {
    const { call, database } = setup("a");
    const base = `/workspace/${key}/`;
    const post = (path, fields) => call(base + path, "a", fields);
    const read = () => database.prepare(`SELECT * FROM ${table} WHERE id = 1`).get();
    assert.equal((await post("new/", original)).status, 303);
    const selected = JSON.stringify([1, read().selection_key]);
    const edit = await target(call, base + "1/edit/");
    const remove = await target(call, base + "1/delete/");
    const toggle = key === "tasks" && await target(call, base);
    assert.equal((await post("1/edit/", { ...update, record: edit })).status, 303);
    const current = read();
    assert.equal((await post("1/edit/", { ...original, record: edit })).status, 409);
    assert.equal((await post("1/delete/", { record: remove })).status, 409);
    if (toggle) assert.equal((await post("1/status/", { record: toggle, completed: "1" })).status, 409);
    await post("bulk-delete/", { selected });
    assert.deepEqual(read(), current);
    const fresh = await target(call, base + "1/delete/");
    assert.equal((await post("1/delete/", { record: fresh })).status, 303);
  }
});

test("a completion invalidates a pending delete confirmation", async () => {
  const { call, database } = setup("a");
  const base = "/workspace/tasks/";
  await call(base + "new/", "a", { title: "pending" });
  const record = await target(call, base + "1/delete/");
  const toggle = await target(call, base);
  assert.equal((await call(base + "1/status/", "a", { record: toggle, completed: "1" })).status, 303);
  assert.equal((await call(base + "1/delete/", "a", { record })).status, 409);
  assert.equal(database.prepare("SELECT completed FROM tasks WHERE id = 1").get().completed, 1);
});

test("legacy records remain editable and identity is checked in the write itself", async () => {
  const { call, database, env } = setup("a");
  database.exec("INSERT INTO tasks (owner, title) VALUES ('a', 'legacy')");
  const path = "/workspace/tasks/1/edit/";
  const record = await target(call, path);
  assert.equal((await call(path, "a", { record, title: "updated" })).status, 303);
  // Simulate another tab replacing the row between the SELECT and UPDATE.
  const fields = new URLSearchParams({ record: await target(call, path), title: "stale" });
  const request = new Request(origin + path, { method: "POST", body: fields,
    headers: { Origin: origin, "oai-authenticated-user-id": "a" } });
  const parse = request.formData.bind(request);
  request.formData = () => {
    database.exec("DELETE FROM tasks; INSERT INTO tasks (owner, title, selection_key) VALUES ('a', 'fresh', 'new-key')");
    return parse();
  };
  assert.equal((await worker.fetch(request, env)).status, 409);
  assert.equal(database.prepare("SELECT title FROM tasks").get().title, "fresh");
});

test("bulk deletion is scoped to the selected records, owner and task filter", async () => {
  const { call, database } = setup("a");
  database.exec(`
    INSERT INTO tasks (id, owner, title, completed) VALUES
      (1, 'a', 'selected', 1), (2, 'a', 'unselected', 1),
      (3, 'b', 'other owner', 1), (4, 'a', 'different filter', 0);
    INSERT INTO bookmarks (id, owner, name, url) VALUES
      (1, 'a', 'keep', 'https://example.com'), (2, 'a', 'stale', 'https://example.com');
  `);
  const fields = new URLSearchParams([1, 3, 4].map(id => ["selected", JSON.stringify([id, null])]));
  const route = "/workspace/tasks/bulk-delete/?status=completed";
  assert.equal((await call(route, "a", {})).status, 422);
  assert.equal((await call(route, "a", fields, "https://unrelated.example")).status, 403);
  assert.equal((await call(route, "a", new URLSearchParams([...fields, ["selected", "broken"]]))).status, 422);
  assert.equal(database.prepare("SELECT count(*) AS total FROM tasks").get().total, 4);
  assert.equal((await call(route, "a", fields)).headers.get("location"), "/workspace/tasks/?status=completed");
  assert.deepEqual(database.prepare("SELECT id FROM tasks ORDER BY id").all().map(row => row.id), [2, 3, 4]);

  database.prepare("DELETE FROM bookmarks WHERE id = 2").run();
  assert.equal((await call("/workspace/links/new/", "a", { name: "replacement", url: "https://example.com" })).status, 303);
  const latest = database.prepare("SELECT id, selection_key FROM bookmarks WHERE name = 'replacement'").get();
  assert.equal(latest.id, 2);
  assert.notEqual(latest.selection_key, null);
  const linksRoute = "/workspace/links/bulk-delete/";
  await call(linksRoute, "a", { selected: JSON.stringify([2, null]) });
  assert.equal(database.prepare("SELECT count(*) AS total FROM bookmarks").get().total, 2);
  await call(linksRoute, "a", { selected: JSON.stringify([latest.id, latest.selection_key]) });
  assert.equal(database.prepare("SELECT name FROM bookmarks").get().name, "keep");
});

test("home metadata is escaped, login is noindex and only current home images are cached", async () => {
  const { env, call, database } = setup();
  database.exec(`INSERT INTO home_images VALUES ('owner', 'photo');
    INSERT INTO about_settings (owner, intro, cards, revision) VALUES ('owner', 'Hello "world" <b>', '[]', 'v1');`);
  env.BUCKET = { get: async () => ({ body: "jpeg" }) };
  const home = await (await call("/", "owner")).text();
  for (const name of ["description", "og:description"]) {
    assert.ok(home.includes(`"${name}" content="Hello &quot;world&quot; &lt;b&gt;"`));
  }
  assert.match(home, /property="og:title" content="个人主页 · 示例站主"/);
  assert.match(home, /property="og:type" content="website"/);
  assert.ok(home.includes(`property="og:image" content="${origin}/home-image/?v=photo"`));
  assert.match(home, /name="twitter:card" content="summary_large_image"/);
  assert.doesNotMatch(home, /noindex/);
  const guest = await (await call("/")).text();
  assert.match(guest, /name="description"/);
  assert.doesNotMatch(guest, /Hello|photo/);
  assert.match(await (await call("/workspace/")).text(), /name="robots" content="noindex"/);
  const image = await call("/home-image/?v=photo", "owner");
  assert.equal(image.headers.get("cache-control"), "private, max-age=31536000, immutable");
  assert.equal((await call("/home-image/?v=old", "owner")).headers.get("cache-control"), "private, no-store");
});

test("422 errors describe only the failed input and keep existing help", async () => {
  const { call } = setup();
  for (const [route, fields, name, help] of [
    ["links/new", { name: "test", url: "javascript:bad" }, "url"],
    ["tasks/new", { title: "task", due_on: "2025-02-30" }, "due_on"],
    ["settings", { display_name: " " }, "display_name", "display-name-help "],
    ["projects/new", { title: "demo", description: " " }, "description"],
  ]) {
    const body = new FormData();
    for (const [key, value] of Object.entries(fields)) body.set(key, value);
    const response = await call("/workspace/" + route + "/", "owner", body);
    assert.equal(response.status, 422);
    const html = await response.text();
    assert.match(html, /id="form-error" tabindex="-1" role="alert"/);
    assert.equal(html.split('aria-invalid="true"').length, 2);
    assert.match(html, new RegExp(`name="${name}"[^>]*aria-invalid="true" aria-describedby="${help ?? ""}form-error"`));
  }
});

test("paired cover uploads serve the thumbnail separately and clean up both files on replacement", async () => {
  const { env, call, database } = setup();
  const files = new Map();
  env.BUCKET = {
    put: (key, bytes) => files.set(key, bytes),
    get: key => ({ body: files.get(key) }),
    delete: key => files.delete(key),
  };
  const form = new FormData();
  form.set("title", "Example");
  form.set("visible", "1");
  form.set("description", "Demo");
  const jpeg = size => new Blob([Uint8Array.of(255, 216, 255), new Uint8Array(size), Uint8Array.of(255, 217)], { type: "image/jpeg" });
  form.set("cover", jpeg(100), "cover.jpg");
  form.set("thumbnail", jpeg(20), "thumbnail.jpg");
  assert.equal((await call("/workspace/projects/new/", "owner", form)).status, 303);
  const { revision } = database.prepare("SELECT revision FROM projects").get();
  const url = "/projects/1/cover/?v=" + revision;
  assert.equal((await (await call(url, "owner")).arrayBuffer()).byteLength, 105);
  const thumb = await call(url + "&size=small", "owner");
  assert.equal(thumb.headers.get("cache-control"), "private, max-age=31536000, immutable");
  assert.equal((await thumb.arrayBuffer()).byteLength, 25);
  assert.match(await (await call("/", "owner")).text(), /&amp;size=small/);
  assert.doesNotMatch(await (await call("/projects/1/", "owner")).text(), /size=small/);
  const keys = [...files.keys()];
  assert.equal(keys.length, 2);
  form.set("revision", revision);
  assert.equal((await call("/workspace/projects/1/edit/", "owner", form)).status, 303);
  assert.ok(keys.every(key => !files.has(key)));
  assert.equal(files.size, 2);
});

test("only explicitly public, visible projects expose metadata to visitors", async () => {
  const { env, call, database } = setup();
  env.PUBLIC_PROJECT_IDS = "1, 3, 4";
  env.BUCKET = { get: () => ({ body: "cover" }) };
  database.exec(`INSERT INTO projects (id, owner, title, description, revision, cover_key, cover_type, visible) VALUES
    (1, 'owner', '作品 <A>', '简介 "测试" & 更多', 'version', 'image', 'image/jpeg', 1),
    (2, 'owner', '私有', '私有简介', 'v2', 'private', 'image/jpeg', 1),
    (3, 'owner', '已下架', '未发布', 'v3', 'hidden', 'image/jpeg', 0),
    (4, 'visitor', '其他账号', '未授权', 'v4', 'other', 'image/jpeg', 1)`);
  for (const user of [undefined, "visitor", "owner"]) {
    const page = await call("/projects/1/", user);
    assert.equal(page.status, 200);
    const head = (await page.text()).split("</head>")[0];
    assert.match(head, /name="description" content="简介 &quot;测试&quot; &amp; 更多"/);
    assert.match(head, /property="og:title" content="作品 &lt;A&gt;/);
    assert.match(head, /property="og:description" content="简介 &quot;测试&quot; &amp; 更多"/);
    assert.match(head, /property="og:type" content="website"/);
    assert.ok(head.includes(`property="og:image" content="${origin}/projects/1/cover/?v=version"`));
    assert.doesNotMatch(head, /noindex|about\.js/);
    assert.equal((await call("/projects/1/cover/?v=version", user)).status, 200);
  }
  for (const id of [2, 3, 4]) {
    const page = await call(`/projects/${id}/`);
    assert.notEqual(page.status, 200);
    const html = await page.text();
    assert.match(html, /name="robots" content="noindex"/);
    assert.doesNotMatch(html, /property="og:|私有简介|未发布|未授权/);
    assert.notEqual((await call(`/projects/${id}/cover/`)).status, 200);
  }
  assert.match(await (await call("/projects/2/", "owner")).text(), /name="robots" content="noindex"/);
  delete env.SITE_OWNER_ID;
  assert.equal((await call("/projects/1/")).status, 401);
});
