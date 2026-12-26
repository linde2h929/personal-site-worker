import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PDFDocument } from "pdf-lib";

const entry = fileURLToPath(new URL("./start.mjs", import.meta.url));

async function availablePort() {
  const socket = createServer();
  await once(socket.listen(0, "127.0.0.1"), "listening");
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
}

function forgedHostStatus(port) {
  return new Promise((resolve, reject) => {
    const message = request({ hostname: "127.0.0.1", port, headers: { Host: "unrelated.example" } }, response => {
      response.resume();
      resolve(response.statusCode);
    });
    message.once("error", reject);
    message.end();
  });
}

test("local HTTP startup, persistent workspace and isolated data directories", { timeout: 45000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), "personal-site-test-"));
  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}`;
  const first = join(directory, "第一份");
  const second = join(directory, "第二份");
  let processHandle;
  let stopped;

  async function stop() {
    if (processHandle && processHandle.exitCode === null && processHandle.signalCode === null) processHandle.kill();
    await stopped;
  }
  t.after(async () => {
    await stop();
    await rm(directory, { recursive: true, force: true });
  });

  async function start(dataDirectory) {
    processHandle = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", entry,
      "--port", String(port), "--data-dir", dataDirectory], { windowsHide: true });
    const child = processHandle;
    stopped = once(child, "close");
    await new Promise((resolve, reject) => {
      let output = "";
      child.stdout.setEncoding("utf8").on("data", chunk => {
        output += chunk;
        if (output.includes(origin)) resolve();
      });
      child.stderr.setEncoding("utf8").on("data", chunk => { output += chunk; });
      child.once("error", reject);
      child.once("close", code => reject(new Error(`Local service exited with code ${code}\n${output}`)));
    });
  }

  const get = (path, options) => fetch(origin + path, options);
  const post = (path, body, source = origin) => get(path, {
    method: "POST", redirect: "manual", headers: { Origin: source },
    body: body instanceof FormData ? body : new URLSearchParams(body),
  });
  async function pageMatches(path, pattern, options) {
    const response = await get(path, options);
    assert.equal(response.status, 200, path);
    assert.match(await response.text(), pattern);
  }

  await start(first);
  await t.test("built pages select scripts and version every minified asset by its delivered content", async () => {
    const urls = new Set();
    for (const [path, modules] of [
      ["/", ["about"]], ["/workspace/", []], ["/resume/", ["resume-viewer"]],
      ["/workspace/settings/", ["home-image-editor", "about"]],
    ]) {
      const html = await (await get(path)).text();
      const sources = Array.from(html.matchAll(/<script [^>]*src="([^"]+)"/g), match => match[1]);
      assert.deepEqual(sources.map(src => src.split("?")[0]), ["navigation", ...modules].map(name => "/static/" + name + ".js"));
      for (const src of sources) urls.add(src);
      for (const [, href] of html.matchAll(/<link rel="(?:stylesheet|icon)"[^>]* href="([^"]+)"/g)) urls.add(href);
      const scene = Array.from(html.matchAll(/(?:data-engine|data-backdrop|src)="(\/static\/(?:assembly\.js|hangar\.webp|bay\.webp)\?v=[^"]+)"/g), match => match[1]);
      assert.equal(scene.length, path === "/" ? 3 : 0);
      for (const src of scene) urls.add(src);
      if (path !== "/") assert.match(html, /name="robots" content="noindex"/);
    }
    assert.equal(urls.size, 9);
    for (const src of urls) {
      const response = await get(src, { headers: { "Accept-Encoding": "br, gzip" } });
      assert.equal(response.headers.get("content-encoding"), "gzip");
      assert.equal(response.headers.get("vary"), "Accept-Encoding");
      assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable");
      const content = Buffer.from(await response.arrayBuffer());
      const hash = createHash("sha256").update(content).digest("hex").slice(0, 8);
      assert.ok(src.endsWith("?v=" + hash), src);
      const plain = await get(src, { headers: { "Accept-Encoding": "gzip;q=0, *;q=1" } });
      assert.equal(plain.headers.get("content-encoding"), null);
      assert.deepEqual(Buffer.from(await plain.arrayBuffer()), content);
    }
  });

  await t.test("versioned PDF engine, Chinese CMap and standard fonts survive compression", async () => {
    const root = new URL("../node_modules/pdfjs-dist/", import.meta.url);
    const { version } = JSON.parse(await readFile(new URL("package.json", root)));
    for (const name of ["pdf.mjs", "pdf.worker.mjs", "cmaps/UniGB-UCS2-H.bcmap", "standard_fonts/LiberationSans-Regular.ttf"]) {
      const path = `/static/pdfjs/${version}/${name}`;
      const response = await get(path, { headers: { "Accept-Encoding": "gzip" } });
      assert.equal(response.headers.get("cache-control"), "private, max-age=31536000, immutable");
      if (name.endsWith(".mjs")) assert.equal(response.headers.get("content-encoding"), "gzip");
      const source = name.endsWith(".mjs") ? "legacy/build/" + name.replace(".mjs", ".min.mjs") : name;
      const expected = await readFile(new URL(source, root));
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected);
      const plain = await get(path, { headers: { "Accept-Encoding": "identity" } });
      assert.equal(plain.headers.get("content-encoding"), null);
      assert.deepEqual(Buffer.from(await plain.arrayBuffer()), expected);
    }
  });

  await pageMatches("/workspace/tasks/", /目前没有未完成的待办/);
  await pageMatches("/workspace/links/", /还没有常用链接/);
  assert.equal((await get("/resume/document.pdf")).status, 404);
  assert.equal(await forgedHostStatus(port), 403);
  assert.equal((await get("/workspace/", { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
  assert.equal((await post("/workspace/tasks/new/", { title: "跨站写入" }, "https://unrelated.example")).status, 403);
  assert.equal((await get("/workspace/tasks/new/", { method: "POST", body: new URLSearchParams({ title: "无来源写入" }) })).status, 403);

  const task = "本机持久化待办";
  assert.equal((await post("/workspace/tasks/new/", { title: task })).status, 303);
  await pageMatches("/workspace/tasks/", new RegExp(task));
  async function recordTarget(path) {
    const html = await (await get(path)).text();
    return html.match(/name="record" value="([^"]+)"/)[1];
  }
  const pending = "/workspace/tasks/";
  const toggle = "/workspace/tasks/1/status/";
  const completed = "/workspace/tasks/?status=completed";
  const record = await recordTarget(pending);
  assert.equal((await post(toggle, { record, completed: "1" })).status, 303);
  await pageMatches(completed, new RegExp(task));
  assert.equal((await post(toggle, { record, completed: "0" })).status, 409);
  assert.equal((await post(toggle, { record: await recordTarget(completed), completed: "0" })).status, 303);
  await pageMatches(pending, new RegExp(task));
  assert.equal((await post(toggle, { record: await recordTarget(pending), completed: "1" })).status, 303);

  assert.equal((await post("/workspace/links/new/", { name: "旧快链", url: "https://example.com" })).status, 303);
  const edit = "/workspace/links/1/edit/";
  assert.equal((await post(edit, { record: await recordTarget(edit), name: "更新快链", url: "https://example.org" })).status, 303);
  await pageMatches("/workspace/links/", /更新快链/, { headers: { "oai-authenticated-user-id": "another-user" } });

  const pdf = await PDFDocument.create();
  pdf.addPage();
  const bytes = await pdf.save();
  const form = new FormData();
  form.set("resume", new Blob([bytes], { type: "application/pdf" }), "sample.pdf");
  assert.equal((await post("/resume/upload/", form)).status, 303);
  const download = "/resume/document.pdf?download=1";
  async function checkDownload() {
    const response = await get(download);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-disposition"), /^attachment/);
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
    assert.equal((await get(download, { method: "HEAD" })).headers.get("content-length"), String(bytes.length));
  }
  await checkDownload();

  const project = new FormData();
  project.set("title", "本地作品示例");
  project.set("description", "作品列表摘要");
  project.set("background", "详情页背景");
  project.set("visible", "1");
  assert.equal((await post("/workspace/projects/new/", project)).status, 303);
  await pageMatches("/", /href="\/projects\/1\/">本地作品示例<\/a>/);
  await pageMatches("/projects/1/", /详情页背景/);

  await stop();
  await start(first);
  await pageMatches(completed, new RegExp(task));
  await pageMatches("/workspace/links/", /https:\/\/example\.org/);
  await pageMatches("/projects/1/", /详情页背景/);
  await checkDownload();

  await stop();
  await start(second);
  await pageMatches("/workspace/tasks/", /目前没有未完成的待办/);
  await pageMatches("/workspace/links/", /还没有常用链接/);
  assert.equal((await get(download)).status, 404);
  assert.equal((await get("/projects/1/")).status, 404);
  assert.equal((await post("/workspace/tasks/new/", { title: "第二目录待办" })).status, 303);

  await stop();
  await start(first);
  await pageMatches("/workspace/tasks/", /目前没有未完成的待办/);
  await pageMatches(completed, new RegExp(task));
  await checkDownload();
});
