import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import worker from "./worker.mjs";

const origin = "https://site.example";
const pdfPath = "/resume/document.pdf";
const uploadPath = "/resume/upload/";

async function fixture(pageCount) {
  const document = await PDFDocument.create();
  for (let page = 0; page < pageCount; page++) document.addPage();
  return document.save();
}

function setup() {
  const files = new Map();
  let fail = false;
  const env = {
    SITE_OWNER_ID: "owner",
    DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) },
    BUCKET: {
      async head(key) {
        return files.has(key) ? { size: files.get(key).length } : null;
      },
      async get(key) {
        return files.has(key) ? { size: files.get(key).length, body: files.get(key) } : null;
      },
      async put(key, bytes) {
        if (fail) throw new Error("Simulated storage error");
        files.set(key, bytes.slice());
      },
    },
  };
  const read = (path, owner = "owner") => worker.fetch(new Request(origin + path, {
    headers: owner ? { "oai-authenticated-user-id": owner } : {},
  }), env);
  const upload = (bytes, owner = "owner", source = origin) => {
    const body = new FormData();
    body.set("resume", new Blob([bytes], { type: "application/pdf" }), "sample.pdf");
    return worker.fetch(new Request(origin + uploadPath, {
      method: "POST", body,
      headers: { Origin: source, ...(owner ? { "oai-authenticated-user-id": owner } : {}) },
    }), env);
  };
  return { env, read, upload, failPut: () => { fail = true; } };
}

test("private resume upload, replacement and unmodified download", async () => {
  const { read, upload } = setup();
  const first = await fixture(1);
  const second = await fixture(2);
  const empty = await (await read("/resume/")).text();
  assert.match(empty, /上传 PDF/);
  assert.doesNotMatch(empty, /<resume-preview|下载 PDF|<iframe/);
  assert.equal((await read(pdfPath)).status, 404);
  assert.equal((await upload(first)).headers.get("location"), "/resume/");
  const page = await (await read("/resume/")).text();
  assert.match(page, /更换 PDF/);
  assert.match(page, /<resume-preview/);
  assert.doesNotMatch(page, /<iframe/);
  assert.equal((await upload(second)).status, 303);
  const downloaded = await read(pdfPath + "?download=1");
  assert.match(downloaded.headers.get("content-disposition"), /^attachment;/);
  assert.equal(downloaded.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()), second);
});

test("unauthorized and failed replacements preserve the current PDF", async () => {
  const { env, read, upload, failPut } = setup();
  const first = await fixture(1);
  assert.equal((await upload(first)).status, 303);
  assert.equal((await read(pdfPath, null)).status, 401);
  assert.equal((await read(pdfPath, "visitor")).status, 403);
  assert.equal((await upload(first, null)).status, 401);
  assert.equal((await upload(first, "visitor")).status, 403);
  delete env.SITE_OWNER_ID;
  assert.equal((await read("/resume/")).status, 403);
  assert.equal((await read(pdfPath)).status, 403);
  assert.equal((await upload(first)).status, 403);
  env.SITE_OWNER_ID = "owner";
  assert.equal((await upload(first, "owner", "https://unrelated.example")).status, 403);
  assert.equal((await upload(new TextEncoder().encode("%PDF-1.7\ninvalid\n%%EOF"))).status, 422);
  assert.equal((await upload(new Uint8Array(8 * 1024 * 1024 + 1))).status, 413);
  failPut();
  const reply = await upload(await fixture(2));
  assert.equal(reply.status, 503);
  assert.match(await reply.text(), /更换 PDF/);
  assert.deepEqual(new Uint8Array(await (await read(pdfPath)).arrayBuffer()), first);
});
