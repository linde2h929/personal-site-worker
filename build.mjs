import { mkdir, readFile, copyFile, readdir, rm } from "node:fs/promises";
import { extname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { build, transform } from "esbuild";

const directory = "node_modules/pdfjs-dist";
const pdfVersion = JSON.parse(await readFile(join(directory, "package.json"), "utf8")).version;
const pdfAssetPrefix = `/static/pdfjs/${pdfVersion}/`;
const assets = [
  ["pdf.mjs", "legacy/build/pdf.min.mjs"],
  ["pdf.worker.mjs", "legacy/build/pdf.worker.min.mjs"],
  ["LICENSE", "LICENSE"],
];
// QuickJS is only used by the PDF scripting sandbox, which this viewer does not load.
const unusedSandboxFiles = new Set(["quickjs-eval.js", "quickjs-eval.wasm", "LICENSE_QUICKJS", "LICENSE_PDFJS_QUICKJS"]);
for (const folder of ["cmaps", "standard_fonts", "iccs", "wasm"]) {
  const entries = await readdir(join(directory, folder), { withFileTypes: true });
  for (const entry of entries) {
    if (folder === "wasm" && unusedSandboxFiles.has(entry.name)) continue;
    if (entry.isFile()) assets.push([`${folder}/${entry.name}`, `${folder}/${entry.name}`]);
  }
}
const types = {
  ".mjs": "text/javascript; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm", ".ttf": "font/ttf", ".otf": "font/otf",
};
const pdf = Object.fromEntries(await Promise.all(assets.map(async ([path, source]) => {
  const file = await readFile(join(directory, source));
  const gzip = gzipSync(file, { level: 9 });
  const compressed = gzip.length < file.length;
  return [path, [types[extname(path)] ?? "application/octet-stream", compressed, (compressed ? gzip : file).toString("base64")]];
})));

await mkdir("dist/server", { recursive: true });
const hostingManifest = ".openai/hosting.json";
const outputManifest = "dist/.openai/hosting.json";
try {
  await mkdir("dist/.openai", { recursive: true });
  await copyFile(hostingManifest, outputManifest);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  await rm(outputManifest, { force: true });
}
const siteAssets = {};
for (const name of ["site.css", "navigation.js", "assembly.js", "hangar.webp", "bay.webp", "home-image-editor.js", "about.js", "resume-viewer.js", "favicon.svg"]) {
  let code;
  const loader = extname(name).slice(1);
  if (name === "navigation.js" || name === "assembly.js") {
    const result = await build({
      entryPoints: [join("assets", name)], bundle: true, write: false, format: name === "assembly.js" ? "esm" : "iife",
      minify: true, target: "es2022", charset: "utf8",
    });
    code = result.outputFiles[0].text;
  } else if (loader === "webp") {
    code = await readFile(join("assets", name));
  } else {
    code = await readFile(join("assets", name), "utf8");
    if (name === "resume-viewer.js") code = `const enginePath = ${JSON.stringify(pdfAssetPrefix)};\n${code}`;
    if (loader !== "svg") {
      ({ code } = await transform(code, { loader, minify: true, target: "es2022", charset: "utf8" }));
    }
  }
  const hash = createHash("sha256").update(code).digest("hex").slice(0, 8);
  const type = { webp: "image/webp", css: "text/css; charset=utf-8", js: types[".js"], svg: "image/svg+xml" }[loader];
  siteAssets[name] = { hash, type, gzip: gzipSync(code, { level: 9 }).toString("base64") };
}
const globals = {
  siteAssets, homePlaceholderSource: await readFile("assets/home-placeholder.svg", "utf8"),
  pdfAssetPrefix, pdfAssets: pdf,
};
await build({
  entryPoints: ["worker.mjs"],
  outfile: "dist/server/index.js",
  bundle: true,
  format: "esm",
  minify: true,
  target: "es2022",
  banner: { js: Object.entries(globals).map(([name, value]) => `const ${name} = ${JSON.stringify(value)};`).join("\n") },
});
