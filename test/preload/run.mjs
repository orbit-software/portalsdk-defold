// One download per engine file: renders portalsdk/manifests/web_template/engine_template.html with
// a fake HTML5 bundle, serves it from a local HTTP server, opens it in headless browsers and checks
//   1. every boot file (archive_files.json, the wasm glue, the wasm, every archive piece) reaches
//      the server as often as the table below allows,
//   2. dmloader.js itself still requests each of them (the hinted response is what it gets),
//   3. each hinted download starts before the SDK script has finished downloading,
//   4. dmloader.js starts only after PortalSDK.initialize() (window.runGame), as before.
//
// Usage: npm install && npm test
//   node run.mjs [--template <engine_template.html>] [--loader <real dmloader.js>] [--cache no-store|max-age]
//                [--browser chromium|firefox|webkit] [--sdk-delay ms] [--init-delay ms] [--visits n] [--report-only]
// --loader runs a real dmloader.js from an HTML5 bundle instead of fixtures/dmloader-stub.js (which
// copies the requests of Defold 1.13.2's); the exe name and the sizes it checks are read from it.
// Without --cache both cache modes run: no-store proves the hint itself is reused, max-age is what
// the game hosts send (browser_ttl one day). Without --browser all three engines run.

import { chromium, firefox, webkit } from "playwright";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { randomBytes } from "node:crypto";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = parseArgs(process.argv.slice(2));
const templatePath = args.template ?? path.join(here, "../../portalsdk/manifests/web_template/engine_template.html");
const cssPath = path.join(here, "../../portalsdk/manifests/web_template/style.css");
const loaderSource = readFileSync(args.loader ?? path.join(here, "fixtures/dmloader-stub.js"), "utf8");
const sdkDelay = Number(args["sdk-delay"] ?? 1500);
const initDelay = Number(args["init-delay"] ?? 6000);
const cacheModes = args.cache ? [args.cache] : ["no-store", "max-age"];
const browsers = args.browser ? [args.browser] : ["chromium", "webkit"];
const reportOnly = Boolean(args["report-only"]);
const EXPECTED_SDK = "https://sdk.portalapp.games/sdk.umd.js";

// A real dmloader.js is generated per game: it names the exe and checks the wasm and glue sizes.
const exe = [...loaderSource.matchAll(/path = "([^"]+)\.wasm";/g)].map((m) => m[1]).find((n) => !n.endsWith("_pthread")) ?? "game";
const wasmSize = Number(loaderSource.match(/wasm_size: (\d+)/)?.[1] ?? 1 << 20);
const glueSize = Number(loaderSource.match(/wasmjs_size: (\d+)/)?.[1] ?? 0);
const glue = readFileSync(path.join(here, "fixtures/wasm-glue.js"), "utf8");

const pieces = { "game0.projectc": 5616, "game0.arci": 49888, "game0.arcd": 2097152, "game1.arcd": 1728435, "game0.dmanifest": 29186 };
const description = {
  content: [
    { name: "game.projectc", size: 5616, pieces: [{ name: "game0.projectc", offset: 0 }] },
    { name: "game.arci", size: 49888, pieces: [{ name: "game0.arci", offset: 0 }] },
    { name: "game.arcd", size: 3825587, pieces: [{ name: "game0.arcd", offset: 0 }, { name: "game1.arcd", offset: 2097152 }] },
    { name: "game.dmanifest", size: 29186, pieces: [{ name: "game0.dmanifest", offset: 0 }] },
  ],
  total_size: 3910277,
};
const build = {
  "dmloader.js": { body: loaderSource, type: "text/javascript", boot: false },
  "archive/archive_files.json": { body: JSON.stringify(description), type: "application/json" },
  [`${exe}_wasm.js`]: { body: glue + " ".repeat(Math.max(0, glueSize - Buffer.byteLength(glue))), type: "text/javascript" },
  [`${exe}.wasm`]: { body: paddedWasm(wasmSize), type: "application/wasm" },
};
for (const [name, size] of Object.entries(pieces)) build[`archive/${name}`] = { body: randomBytes(size), type: "application/octet-stream" };
const bootFiles = Object.keys(build).filter((k) => build[k].boot !== false);

// Requests per file that are allowed besides the one download:
// - dmloader.js requests <exe>_wasm.js twice, an XHR and then a <script src> of the same URL;
//   unless the HTTP cache answers the second (Chromium with max-age), both reach the server,
//   with or without this template.
// - archive_files.json is read by the template to learn the piece names and again by dmloader.js;
//   the second read is answered by the HTTP cache unless the host forbids caching.
// - WebKit gets no hints (see the template): every file after runGame, as before.
function allowed(key, cache, browser) {
  if (key === `${exe}_wasm.js` && !(browser === "chromium" && cache === "max-age")) return 2;
  if (key === "archive/archive_files.json" && cache === "no-store" && browser !== "webkit") return 2;
  return 1;
}
const hinted = (key, browser) => browser !== "webkit";

const template = readFileSync(templatePath, "utf8");
const failures = [];
if (!template.includes(`<script src="${EXPECTED_SDK}"></script>`)) failures.push(`template does not load the SDK from ${EXPECTED_SDK}`);

for (const browser of browsers)
  for (const cache of cacheModes) {
    const visits = await run(browser, cache);
    visits.forEach((visit, i) => report(browser, cache, i + 1, visit));
  }
if (failures.length) {
  console.log("\nFAIL\n" + failures.map((f) => "  - " + f).join("\n"));
  if (!reportOnly) process.exit(1);
} else console.log("\nPASS");

// Opens the page `visits` times in one browser profile; a later visit sees what the first one left
// in the HTTP cache. The server answers If-None-Match with 304.
async function run(browserName, cache) {
  let log = [];
  const sdk = await listen((req, res) => {
    setTimeout(() => {
      res.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store", "timing-allow-origin": "*" });
      res.end(fakeSdk(initDelay));
    }, sdkDelay);
  }, "localhost"); // another origin, like sdk.portalapp.games
  const sdkUrl = `http://localhost:${sdk.port}/sdk.umd.js`;
  const game = await listen((req, res) => {
    const url = new URL(req.url, "http://x");
    const key = url.pathname.slice(1) || "index.html";
    const entry = { key, query: url.search, dest: req.headers["sec-fetch-dest"], mode: req.headers["sec-fetch-mode"] };
    log.push(entry);
    const file = key === "index.html" ? { body: render(template, sdkUrl), type: "text/html" } : build[key];
    if (!file) return res.writeHead((entry.status = 404)).end();
    const headers = {
      "content-type": file.type,
      "cache-control": key === "index.html" || cache === "no-store" ? "no-store" : "public, max-age=86400",
      etag: `"${key}-1"`,
    };
    if (req.headers["if-none-match"] === headers.etag) return res.writeHead((entry.status = 304), headers).end();
    res.writeHead((entry.status = 200), headers);
    res.end(file.body);
  });

  const engines = { chromium, firefox, webkit };
  const browser = await engines[browserName].launch(browserName === "chromium" ? { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } : {});
  const context = await browser.newContext();
  const out = [];
  for (let i = 0; i < Number(args.visits ?? 1); i++) {
    log = [];
    const page = await context.newPage();
    const consoleLines = [];
    page.on("console", (m) => consoleLines.push(`${m.type()}: ${m.text()}`));
    await page.addInitScript({ path: path.join(here, "fixtures/request-log.js") });
    await page.goto(`http://127.0.0.1:${game.port}/index.html`);
    await page.waitForFunction(() => window.__runGameAt !== undefined, null, { timeout: 60000 });
    await waitQuiet(page, () => log, bootFiles);
    const browserSide = await page.evaluate(() => ({
      runGameAt: window.__runGameAt,
      initializedAt: window.__initializedAt,
      resources: performance.getEntriesByType("resource").map((e) => ({ name: e.name, initiator: e.initiatorType, start: e.startTime, end: e.responseEnd })),
      requests: window.__requestLog,
    }));
    await page.close();
    out.push({ log, consoleLines, ...browserSide });
  }
  await browser.close();
  game.server.close();
  sdk.server.close();
  return out;
}

function report(browser, cache, visit, r) {
  const sdkEntry = r.resources.find((e) => e.name.includes("/sdk.umd.js"));
  console.log(`\n== ${browser}, cache: ${cache}, visit ${visit}  (SDK response delayed ${sdkDelay} ms, initialize() ${initDelay} ms)`);
  console.log(`SDK script finished at ${ms(sdkEntry?.end)}, initialize() resolved at ${ms(r.initializedAt)}, runGame at ${ms(r.runGameAt)}`);
  console.log("file                         200s  304s  first start  dmloader.js requests (kind @ time)");
  for (const key of bootFiles) {
    const hits = r.log.filter((l) => l.key === key);
    const full = hits.filter((h) => h.status === 200).length;
    const entries = r.resources.filter((e) => new URL(e.name).pathname === "/" + key);
    const first = Math.min(...entries.map((e) => e.start), ...r.requests.filter((q) => new URL(q.url).pathname === "/" + key).map((q) => q.t));
    const engine = r.requests.filter((q) => new URL(q.url).pathname === "/" + key && q.t >= r.runGameAt);
    console.log(`${key.padEnd(28)} ${String(full).padStart(4)}  ${String(hits.length - full).padStart(4)}  ${ms(first).padStart(11)}  ${engine.map((q) => `${q.kind}${q.ok === false ? "(failed)" : ""} @ ${ms(q.t)}`).join(", ") || "none"}`);
    const where = `[${browser} ${cache}] ${key}`;
    if (!engine.length) failures.push(`${where}: dmloader.js never requested it`);
    if (engine.some((q) => q.ok === false)) failures.push(`${where}: dmloader.js's request failed`);
    if (visit > 1) continue; // later visits are reported, not judged
    const limit = allowed(key, cache, browser);
    if (hits.length > limit) failures.push(`${where}: ${hits.length} requests, expected at most ${limit} (${hits.map((h) => `${h.status} ${h.dest}/${h.mode}${h.query}`).join(", ")})`);
    if (hinted(key, browser) && !(first < sdkEntry?.end)) failures.push(`${where}: download started at ${ms(first)}, not before the SDK script finished (${ms(sdkEntry?.end)})`);
    if (!hinted(key, browser) && first < r.runGameAt) failures.push(`${where}: not hinted in ${browser}, yet requested before runGame`);
  }
  if (process.env.DEBUG_CONSOLE) for (const l of r.consoleLines) console.log("  | " + l.slice(0, 200));
  const unused = r.consoleLines.filter((l) => /preloaded using link preload but not used within a few seconds/.test(l));
  if (unused.length) console.log(`console: ${unused.length} "preloaded but not used within a few seconds" warnings (expected: the engine starts after initialize())`);
  for (const l of r.consoleLines.filter((l) => /preload/i.test(l) && !unused.includes(l))) {
    console.log("console " + l);
    failures.push(`[${browser} ${cache}] visit ${visit}: ${l}`);
  }
}

// The part of Mustache that bob uses in this template: {{! comments }}, {{#section}} / {{^inverted}},
// {{{raw}}} and {{escaped}} variables.
function render(text, sdkUrl) {
  const vars = {
    "project.title": "Preload test", "project.version": "1.0", "exe-name": exe,
    DEFOLD_CUSTOM_CSS_INLINE: readFileSync(cssPath, "utf8"),
    DEFOLD_HAS_WASM_ENGINE: true, DEFOLD_HAS_WASM_PTHREAD_ENGINE: false,
    DEFOLD_ARCHIVE_LOCATION_PREFIX: "archive", DEFOLD_ARCHIVE_LOCATION_SUFFIX: "",
  };
  const sections = (t) =>
    t.replace(/\{\{([#^])([\w.-]+)\}\}([\s\S]*?)\{\{\/\2\}\}/g, (_, kind, name, body) => (Boolean(vars[name]) === (kind === "#") ? sections(body) : ""));
  return sections(text.replace(/\{\{![\s\S]*?\}\}\n?/g, ""))
    .replace(/\{\{\{\s*([\w.-]+)\s*\}\}\}/g, (_, name) => String(vars[name] ?? ""))
    .replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, name) => String(vars[name] ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`))
    .replace(/<script src="https:\/\/[^"]*\/sdk\.umd\.js"><\/script>/, `<script src="${sdkUrl}"></script>`);
}

function fakeSdk(delay) {
  return `window.PortalSDK = {
  initialize: () => new Promise((resolve) => setTimeout(() => { window.__initializedAt = performance.now(); resolve(); }, ${delay})),
  initializeOverlay: async () => { window.__runGameAt = performance.now(); if (window.runGame) window.runGame(); },
  gameReady: () => {},
};`;
}

// A valid empty wasm module padded with a custom section to exactly `size` bytes.
function paddedWasm(size) {
  const leb = (n) => { const b = []; do { let x = n & 0x7f; n >>>= 7; if (n) x |= 0x80; b.push(x); } while (n); return b; };
  const name = [...Buffer.from("pad")];
  for (let payload = size - 8 - 1 - name.length - 1; payload > 0; payload--) {
    const body = 1 + name.length + payload;
    const total = 8 + 1 + leb(body).length + body;
    if (total === size) return Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 0, ...leb(body), name.length, ...name]), Buffer.alloc(payload)]);
  }
  throw new Error("cannot pad wasm to " + size);
}

async function waitQuiet(page, log, keys) {
  const deadline = Date.now() + 60000;
  let seen = -1;
  while (Date.now() < deadline) {
    const loaderDone = await page.evaluate((keys) => keys.every((k) => (window.__requestLog || []).some((q) => q.url.endsWith("/" + k) && q.done && q.t >= window.__runGameAt)), keys);
    if (loaderDone && log().length === seen) return;
    seen = log().length;
    await new Promise((r) => setTimeout(r, 1500));
  }
}

function listen(handler, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const server = createServer(handler);
    server.listen(0, host, () => resolve({ server, port: server.address().port }));
  });
}

function parseArgs(list) {
  const out = {};
  for (let i = 0; i < list.length; i++) {
    const m = list[i].match(/^--([\w-]+)$/);
    if (!m) continue;
    out[m[1]] = list[i + 1] && !list[i + 1].startsWith("--") ? list[++i] : true;
  }
  return out;
}

function ms(v) {
  return Number.isFinite(v) ? `${Math.round(v)} ms` : "-";
}
