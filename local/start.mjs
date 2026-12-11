import { once } from "node:events";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { openStorage } from "./storage.mjs";

const host = "127.0.0.1";
const maxBody = 8 * 1024 * 1024 + 64 * 1024;
const project = fileURLToPath(new URL("../", import.meta.url));
const readMethods = new Set(["GET", "HEAD"]);
const localHeaders = {
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Frame-Options": "DENY",
};

function reply(response, status, message, headers = {}) {
  response.writeHead(status, {
    ...localHeaders, ...headers, "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8",
  });
  response.end(message);
}

async function readBody(request) {
  if (Number(request.headers["content-length"]) > maxBody) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBody) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function serve(request, response, worker, env, authority) {
  const origin = `http://${authority}`;
  // Check the actual listener and Host before the request reaches the local owner.
  const hostHeaders = request.headersDistinct.host;
  if (request.socket.remoteAddress !== host || hostHeaders?.length !== 1 || hostHeaders[0] !== authority) {
    return reply(response, 403, "请使用启动窗口显示的 127.0.0.1 地址。");
  }
  const fetchSite = request.headers["sec-fetch-site"];
  const source = request.headers.origin;
  const post = request.method === "POST";
  if ((fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") ||
      (source && source !== origin) || (post && source !== origin)) {
    return reply(response, 403, "请求来源无效，请直接打开本地网站。");
  }
  if (!post && !readMethods.has(request.method)) {
    return reply(response, 405, "不支持此请求方式。", { Allow: "GET, HEAD, POST" });
  }
  if (!request.url?.startsWith("/") || URL.parse(request.url, origin)?.origin !== origin) {
    return reply(response, 400, "请求地址无效。");
  }
  const body = post ? await readBody(request) : undefined;
  if (body === null) {
    response.once("finish", () => request.destroy());
    return reply(response, 413, "上传内容超过大小限制。", { Connection: "close" });
  }
  const headers = new Headers(request.headers);
  headers.delete("oai-authenticated-user-id");
  const result = await worker.fetch(new Request(origin + request.url, { method: request.method, headers, body }), env);
  response.writeHead(result.status, { ...Object.fromEntries(result.headers), ...localHeaders });
  if (request.method === "HEAD" || !result.body) {
    await result.body?.cancel();
    response.end();
    return;
  }
  await pipeline(Readable.fromWeb(result.body), response);
}

async function start() {
  const { values } = parseArgs({ options: { port: { type: "string", default: "8787" }, "data-dir": { type: "string" } } });
  const port = Number(values.port);
  if (!/^\d+$/.test(values.port) || port < 1 || port > 65535) {
    throw new Error("请使用 --port 指定 1 到 65535 之间的端口。");
  }
  const directory = values["data-dir"] ? resolve(values["data-dir"]) : resolve(project, ".local-data");
  process.chdir(project);
  await import("../build.mjs");
  const { default: worker } = await import("../dist/server/index.js");
  const storage = openStorage(directory);
  const authority = new URL(`http://${host}:${port}`).host;
  const server = createServer({ requestTimeout: 30000 }, (request, response) => {
    serve(request, response, worker, storage.env, authority).catch(error => {
      if (response.destroyed) return;
      console.error(error);
      if (response.headersSent) response.destroy();
      else reply(response, 500, "请求失败，请查看启动窗口。");
    });
  });
  server.once("close", storage.close);
  try {
    await once(server.listen(port, host), "listening");
  } catch (error) {
    storage.close();
    throw error;
  }
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => server.close());
  console.log(`本地网站 http://${authority}/`);
  console.log(`数据目录 ${directory}`);
  console.log("按 Ctrl+C 停止。");
}

try {
  await start();
} catch (error) {
  if (error.code === "EADDRINUSE") console.error("端口已被占用，请使用 --port 8788 或另一个可用端口重试。");
  else if (error.code === "ERR_MODULE_NOT_FOUND") console.error("缺少依赖，请先运行 README 中的依赖安装命令。");
  else console.error(error.message);
  process.exitCode = 1;
}
