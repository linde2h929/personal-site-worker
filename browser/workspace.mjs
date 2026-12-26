import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { PDFDocument } from "pdf-lib";
import { chromium } from "playwright-core";

const tasks = "/workspace/tasks/";
const listLink = ".home-task-card .text-link";

async function start(t) {
  const socket = createServer();
  await once(socket.listen(0, "127.0.0.1"), "listening");
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const directory = await mkdtemp(join(tmpdir(), "workspace-browser-"));
  const child = spawn(process.execPath, ["local/start.mjs", "--port", String(port), "--data-dir", directory],
    { stdio: ["ignore", "pipe", "inherit"] });
  const stopped = once(child, "close");
  t.after(async () => {
    child.kill();
    await stopped;
    await rm(directory, { recursive: true, force: true });
  });
  let output = "";
  for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
    output += chunk;
    if (output.includes(origin)) return origin;
  }
  throw new Error("Local server did not start");
}

// Hold one request until the second user action, independent of machine speed.
async function hold(page, pattern, action, capture = false) {
  const ready = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route(pattern, async route => {
    const response = capture && await route.fetch();
    ready.resolve();
    await release.promise;
    if (response) await route.fulfill({ response });
    else await route.continue();
  }, { times: 1 });
  try {
    await action(ready.promise);
  } finally {
    release.resolve();
  }
}

async function exercise(t, browser, origin, width, height) {
  const mobile = width < 500;
  const context = await browser.newContext({ baseURL: origin, viewport: { width, height },
    isMobile: mobile, hasTouch: mobile });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const press = selector => mobile ? page.locator(selector).tap() : page.locator(selector).click();
  const create = async title => {
    const result = await context.request.post(tasks + "new/", {
      headers: { Origin: origin }, form: { title }, maxRedirects: 0,
    });
    assert.equal(result.status(), 303);
  };
  const a = `任务A-${width}`;
  const b = `任务B-${width}`;
  const old = `旧任务-${width}`;
  await create(a);
  await create(old);

  await t.test("stale confirmation cannot delete a replacement", async () => {
    await page.goto(tasks);
    await press(`[aria-label="删除 ${old}"]`);
    await page.locator(".editor").waitFor();
    const confirmation = page.url();
    const other = await context.newPage();
    await other.goto(confirmation);
    await other.locator(".editor button").click();
    await other.waitForURL(tasks);
    await create(b);
    await other.goto(confirmation);
    assert.ok((await other.locator(".editor").innerText()).includes(b), "expected id reuse");
    await other.close();
    const response = page.waitForResponse(r => r.url() === confirmation && r.request().method() === "POST");
    await press(".editor button");
    assert.equal((await response).status(), 409);
    await page.getByRole("alert").waitFor();
    await page.goto(tasks);
    await page.getByText(b, { exact: true }).waitFor();
  });

  await t.test("back navigation cannot turn Enter in an editor into a deletion", async () => {
    await page.goto(tasks);
    await press(`[aria-label="删除 ${a}"]`);
    await page.locator(".editor").waitFor();
    const deletion = page.url();
    await press(".form-actions a");
    await press(`[aria-label="编辑 ${b}"]`);
    await page.locator("#title").fill("草稿");
    const edit = page.url();
    const posts = [];
    const track = r => { if (r.method() === "POST") posts.push(r.url()); };
    page.on("request", track);
    await hold(page, deletion, async ready => {
      await page.evaluate(() => history.go(-2));
      await ready;
      assert.equal(page.url(), deletion);
      assert.equal(await page.locator(".editor form").evaluate(f => f.action), edit);
      await page.locator("#title").press("Enter");
    });
    await page.getByRole("heading", { name: "删除待办" }).waitFor();
    page.off("request", track);
    assert.deepEqual(posts, []);
    await page.goto(tasks);
    for (const title of [a, b]) await page.getByText(title, { exact: true }).waitFor();
  });

  await t.test("navigation and completion in either order show the committed list", async () => {
    const toggle = `[aria-label="完成 ${b}"]`;
    const check = async pending => {
      await page.waitForURL(tasks);
      await page.locator(".list-panel").waitFor();
      assert.equal(await page.locator(toggle).count(), Number(pending));
      const response = await context.request.get(tasks);
      assert.equal((await response.text()).includes(b), pending);
    };
    await page.goto("/");
    await hold(page, "**/tasks/*/status/**", async ready => {
      await press(toggle);
      await ready;
      await press(listLink);
    });
    await check(false);
    await press(".status-nav a:last-child");
    await hold(page, "**/tasks/*/status/**", async ready => {
      await press(`[aria-label="重新打开 ${b}"]`);
      await ready;
      await press(".status-nav a:first-child");
    });
    await check(true);
    await page.goto("/");
    await hold(page, origin + tasks, async ready => {
      await press(listLink);
      await ready;
      await press(toggle);
    }, true);
    await check(false);
  });

  await t.test("reselecting the visible filter during Back keeps the URL and controls in sync", async () => {
    await page.goto("/");
    await press(listLink);
    await page.waitForURL(tasks);
    await hold(page, origin + "/", async ready => {
      await page.goBack();
      await ready;
      await press(".status-nav a:first-child");
    });
    assert.equal(page.url(), origin + tasks);
    const toggle = `[aria-label="完成 ${a}"]`;
    await press(toggle);
    await page.locator(toggle).waitFor({ state: "detached" });
    const done = await context.request.get(tasks + "?status=completed");
    assert.ok((await done.text()).includes(a));
  });

  await t.test("a stale delete confirmation cannot remove a renamed task", async () => {
    const title = `待改名-${width}`;
    const renamed = `新名称-${width}`;
    await create(title);
    await page.goto(tasks);
    await press(`[aria-label="删除 ${title}"]`);
    await page.locator(".editor").waitFor();
    const other = await context.newPage();
    await other.goto(tasks);
    await other.getByLabel(`编辑 ${title}`, { exact: true }).click();
    await other.locator("#title").fill(renamed);
    await other.locator(".editor button").click();
    await other.waitForURL(tasks);
    await other.getByText(renamed, { exact: true }).waitFor();
    await other.close();
    const response = page.waitForResponse(r => r.request().method() === "POST");
    await press(".editor button");
    assert.equal((await response).status(), 409);
    await page.getByRole("alert").waitFor();
    await page.goto(tasks);
    await page.getByText(renamed, { exact: true }).waitFor();
  });

  await t.test("query parameters do not reset scroll when toggling a summary task", async () => {
    const title = `来源测试-${width}`;
    await create(title);
    const done = `[aria-label="重新打开 ${title}"]`;
    const open = `[aria-label="完成 ${title}"]`;
    for (const path of ["/?ref=share", "/workspace/?ref=share"]) {
      await page.goto(path);
      await page.locator(open).evaluate(el => el.scrollIntoView({ block: "center" }));
      // The new mobile dashboard puts tasks first, so centering alone can leave scrollY at zero.
      if (mobile && path.startsWith("/workspace/")) await page.evaluate(() => scrollTo(0, 80));
      const position = await page.evaluate(() => scrollY);
      if (mobile || path.startsWith("/?")) assert.ok(position > 0);
      await press(open);
      await page.locator(done).waitFor();
      assert.equal(await page.evaluate(() => scrollY), position);
      await press(done);
      await page.locator(open).waitFor();
      assert.equal(await page.evaluate(() => scrollY), position);
      assert.equal(page.url(), origin + path);
    }
  });

  await t.test("a second toggle blocked during submission is clearly marked for retry", async () => {
    const first = `连续操作一-${width}`;
    const second = `连续操作二-${width}`;
    await create(first);
    await create(second);
    await page.goto("/");
    await hold(page, "**/tasks/*/status/**", async ready => {
      await press(`[aria-label="完成 ${first}"]`);
      await ready;
      await press(`[aria-label="完成 ${second}"]`);
    });
    await page.getByLabel(`重新打开 ${first}`, { exact: true }).waitFor();
    assert.match(await page.getByRole("alert").innerText(), /未提交/);
    await press(`[aria-label="完成 ${second}"]`);
    await page.getByLabel(`重新打开 ${second}`, { exact: true }).waitFor();
    assert.equal(await page.getByRole("alert").count(), 0);
  });

  await t.test("edit and delete retain list scroll without a document reload", async () => {
    for (let i = 0; i < 24; i++) await create(`条目${width}-${i}`);
    await page.goto(tasks + "?status=pending");
    const edit = `[aria-label="编辑 条目${width}-12"]`;
    const row = page.locator(edit);
    await row.evaluate(link => link.scrollIntoView({ block: "center" }));
    const position = await page.evaluate(() => scrollY);
    assert.ok(position > 0);
    const documents = [];
    const track = r => { if (r.resourceType() === "document") documents.push(r.url()); };
    page.on("request", track);
    await press(edit);
    await page.locator("#title").fill("已编辑");
    await press(".editor button");
    await page.waitForURL(tasks);
    assert.equal(await page.evaluate(() => scrollY), position);
    await press('[aria-label="删除 已编辑"]');
    await press(".editor button");
    await page.waitForURL(tasks);
    assert.equal(await page.evaluate(() => scrollY), position);
    assert.equal(await page.getByText("已编辑", { exact: true }).count(), 0);
    page.off("request", track);
    assert.deepEqual(documents, []);
  });

  await t.test("bookmark validation, edit and bulk deletion", async () => {
    const links = "/workspace/links/";
    const name = `链接-${width}`;
    await page.goto(links + "new/");
    await page.locator("#name").fill(name);
    await page.locator("#url").fill("https://example.org");
    await press(".editor button");
    await press(`[aria-label="编辑 ${name}"]`);
    await page.locator("#url").fill("https://");
    await press(".editor button");
    await page.getByRole("alert").waitFor();
    await page.locator("#url").fill("https://example.org/updated");
    await press(".editor button");
    await page.waitForURL(links);
    await page.locator('a[href="https://example.org/updated"]').waitFor();
    await press("[data-bulk-toggle]");
    await press(`[aria-label="选择 ${name}"]`);
    await press("[data-bulk-open]");
    await press('dialog button[type="submit"]');
    await page.locator(".list-empty").waitFor();
    assert.equal(await page.locator("dialog[open]").count(), 0);
    assert.equal((await (await context.request.get(links)).text()).includes(name), false);
  });
  await t.test("the quick panel shares task state with the home list without moving the viewport", async () => {
    const title = `面板待办-${width}`;
    await create(title);
    await page.goto("/");
    await press("[data-quick]");
    const overlay = page.locator(".quick-panel[open]");
    await overlay.waitFor();
    await press(`[aria-label="完成 ${title}"]`);
    await overlay.getByLabel(`重新打开 ${title}`).waitFor();
    await press('[aria-label="关闭快捷面板"]');
    await page.locator("#terminal").getByLabel(`重新打开 ${title}`).waitFor();
    assert.equal(await page.evaluate(() => scrollY), 0);
    assert.equal(await page.locator(".home-overview").count(), 1);
    await press("[data-quick]");
    await page.keyboard.press("Escape");
    await overlay.waitFor({ state: "detached" });
  });

  await t.test("the scroll scene is reversible and removed when leaving the homepage", async () => {
    await page.goto("/");
    await page.locator(".inspection canvas, lin-hangar[data-still]").first().waitFor({ state: "attached" });
    if (await page.locator(".inspection canvas").count()) {
      await page.evaluate(() => scrollTo(0, innerHeight));
      await page.waitForFunction(() => document.querySelector(".inspection").style.opacity === "1");
      await page.evaluate(() => scrollTo(0, 0));
      await page.waitForFunction(() => document.querySelector(".inspection").style.opacity === "0");
    } else {
      assert.equal(await page.locator(".hangar-plate").evaluate(img => img.naturalWidth > 0), true);
    }
    await press("[data-motion]");
    await page.locator("lin-hangar[data-paused]").waitFor();
    await press(".enter");
    await page.waitForURL("**/#about");
    await press(".header-button");
    await page.waitForURL("**/workspace/");
    assert.equal(await page.locator(".inspection canvas").count(), 0);
    await press(".brand");
    await page.locator("lin-hangar").waitFor();
    assert.equal(await page.locator("lin-hangar").count(), 1);
  });

  await t.test("reduced motion bypasses the engine and keeps navigation usable", async () => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const requested = [];
    const track = r => { if (r.url().includes("/static/assembly.js")) requested.push(r.url()); };
    page.on("request", track);
    try {
      await page.goto("/");
      await page.locator("lin-hangar[data-paused]").waitFor();
      await press(".enter");
      await page.waitForURL("**/#about");
      await press(".bead");
      assert.equal(await page.locator(".bead.lit").count(), 1);
      await press('.chapters a[href="/#projects"]');
      await page.waitForURL("**/#projects");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(requested, []);
    } finally {
      page.off("request", track);
      await page.emulateMedia({ reducedMotion: "no-preference" });
    }
  });
  await t.test("an unavailable 3D module leaves the poster and chapters usable", async () => {
    await page.route("**/static/assembly.js?*", route => route.abort(), { times: 1 });
    await page.goto("/");
    await page.locator("lin-hangar[data-still]").waitFor();
    await page.locator(".hangar-plate").evaluate(img => img.decode());
    await press(".enter");
    await page.waitForURL("**/#about");
    assert.equal(await page.locator(".inspection canvas").count(), 0);
  });

  await t.test("photo and covered project round-trip through the new homepage", async () => {
    const art = join(process.cwd(), "assets", "hangar.webp");
    await page.goto("/workspace/settings/");
    await page.locator("#home-image-file:enabled").setInputFiles(art);
    await press('home-image-editor button[type="submit"]');
    await page.locator('[data-current-image][src^="/home-image/"]').waitFor();
    const title = `展览测试-${width}`;
    await page.goto("/workspace/projects/new/");
    await page.locator("#project-title").fill(title);
    await page.locator("#project-description").fill("封面与详情测试");
    await page.locator("#project-cover").setInputFiles(art);
    await page.locator(".project-visibility input").check();
    await press(".project-editor button");
    await page.waitForURL("**/workspace/projects/");
    await press(".brand");
    await page.locator('.profile-visual img[src^="/home-image/"]').waitFor();
    const card = page.locator(".project-card").filter({ hasText: title });
    await card.scrollIntoViewIfNeeded();
    await card.locator("img").evaluate(image => image.decode());
    await card.locator(".project-card-link").click();
    await page.getByRole("heading", { name: title }).waitFor();
    await page.locator(".project-detail-cover").evaluate(image => image.decode());
  });

  await t.test("the personal terminal opens the private PDF viewer", async () => {
    await page.goto("/");
    await press('.terminal-links a[href="/resume/"]');
    const pdf = await PDFDocument.create();
    pdf.addPage().drawText("Private viewer test");
    await page.locator('input[name="resume"]').setInputFiles({
      name: "test.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save())
    });
    await page.locator(".resume-sheet canvas").waitFor();
    assert.equal(await page.locator(".resume-sheet").count(), 1);
  });
  assert.deepEqual(errors, []);
}

test("workspace browser regressions", { timeout: 120000 }, async t => {
  const origin = await start(t);
  const executablePath = process.env.CHROMIUM_PATH ||
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);
  const browser = await chromium.launch({ executablePath });
  t.after(() => browser.close());
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await t.test(`${width} × ${height}`, child => exercise(child, browser, origin, width, height));
  }
});
