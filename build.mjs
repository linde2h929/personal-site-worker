import { mkdir, readFile, copyFile, readdir, rm } from "node:fs/promises";
import { extname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

const [css, placeholder, navigation, viewer, homeImageEditor, about] = await Promise.all([
  readFile("assets/site.css", "utf8"),
  readFile("assets/home-placeholder.svg", "utf8"),
  readFile("assets/navigation.js", "utf8"),
  readFile("assets/resume-viewer.js", "utf8"),
  readFile("assets/home-image-editor.js", "utf8"),
  readFile("assets/about.js", "utf8"),
]);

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
const globals = {
  cssSource: css, homePlaceholderSource: placeholder,
  navigationSource: navigation,
  homeImageEditorSource: homeImageEditor,
  aboutSource: about,
  resumeViewerSource: `const enginePath = ${JSON.stringify(pdfAssetPrefix)};\n${viewer}`,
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
