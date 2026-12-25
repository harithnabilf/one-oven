// A real browser walks through One Oven: ask the cooks, say no, say yes, and make a new
// recipe site with the publish page and put it on the board.
//
//   node tests/e2e.mjs      (or: npm run e2e)
//
// It builds into a temporary folder, serves every site on free local ports and removes both
// at the end. It prints one line per check and exits with 1 when a check fails.
// Needs Playwright. `npm test` does not, so this file is not part of it.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "../scripts/build.mjs";
import { handler, serveAll } from "../scripts/serve.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PATIENCE = 12_000;
const NEW_DISH = "Leek and potato bake";

/** Find Playwright in this project, then in the tools folders under /opt. */
function findPlaywright() {
  let shared = [];
  try {
    shared = readdirSync("/opt").map((name) => `/opt/${name}/lib/node_modules/`);
  } catch { /* no /opt on this computer */ }
  for (const from of [path.join(ROOT, "package.json"), ...shared]) {
    try {
      return createRequire(from)("playwright");
    } catch { /* try the next place */ }
  }
  console.error("This test needs Playwright. Install it, then run this again:\n  npm install --no-save playwright\n  npx playwright install chromium");
  process.exit(1);
}

/** Find a run of free ports on both loopback addresses. */
async function freePorts(count) {
  const free = (port, host) => new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", (error) => resolve(error.code !== "EADDRINUSE" && error.code !== "EACCES"));
    probe.listen(port, host, () => probe.close(() => resolve(true)));
  });
  for (let base = 9220; base < 60_000; base += count) {
    const ports = Array.from({ length: count }, (_, i) => base + i);
    const all = await Promise.all(ports.flatMap((port) => [free(port, "127.0.0.1"), free(port, "::1")]));
    if (all.every(Boolean)) return ports;
  }
  throw new Error("No free ports.");
}

/** Read a ZIP file whose entries are stored, not compressed: that is what kit/zip.mjs writes. */
function unzip(bytes) {
  const files = new Map();
  for (let at = 0; bytes.readUInt32LE(at) === 0x04034b50;) {
    assert.equal(bytes.readUInt16LE(at + 8), 0, "the entry is stored");
    const size = bytes.readUInt32LE(at + 18);
    const nameEnd = at + 30 + bytes.readUInt16LE(at + 26);
    const start = nameEnd + bytes.readUInt16LE(at + 28);
    files.set(bytes.toString("utf8", at + 30, nameEnd), bytes.subarray(start, start + size));
    at = start + size;
  }
  return files;
}

/** Runs in every page: keep what is sent through a message port, and count what moves. */
function watchPage() {
  window.sentToSites = [];
  const post = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function postMessage(data, ...rest) {
    if (data?.type) window.sentToSites.push(JSON.parse(JSON.stringify(data)));
    return post.call(this, data, ...rest);
  };
  window.framesWithMotion = 0;
  const look = () => {
    const moving = document.getAnimations().some((item) => item.playState === "running" && item.effect?.getComputedTiming().duration > 1);
    if (moving) window.framesWithMotion += 1;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

let failed = 0;
const pageErrors = [];
/** Run one check and print one line for it. */
async function check(name, run) {
  try {
    await run();
    console.log(`ok    ${name}`);
  } catch (error) {
    failed += 1;
    const lines = String(error.message).replace(/\u001b\[\d+m/g, "").split("\n").slice(0, 4);
    if (pageErrors.length) lines.push(`The page also reported: ${pageErrors.at(-1)}`);
    console.log(`FAIL  ${name}\n      ${lines.join("\n      ")}`);
  }
}

const { chromium } = findPlaywright();
const started = Date.now();
const watchdog = setTimeout(() => {
  console.error("Stopped: the test took more than 60 seconds.");
  process.exit(1);
}, 60_000);
const temp = mkdtempSync(path.join(os.tmpdir(), "one-oven-e2e-"));
process.on("exit", () => rmSync(temp, { recursive: true, force: true }));
const closers = [];
/** Every request each site's server really got: {port, method, url}. */
const requests = [];
const listen = (server) => server.on("request", ({ method, url }) => requests.push({ port: server.address().port, method, url }));

try {
  const ports = await freePorts(7);
  const guestPort = ports[6];
  const built = await build({ out: path.join(temp, "dist"), basePort: ports[0], quiet: true });
  assert.deepEqual(built.errors, []);
  const running = await serveAll(built.dist);
  running.servers.forEach(listen);
  closers.push(running.close);
  const oven = built.sites[0].origin;
  /** Requests that reached a site other than the oven, from this point in the log on. */
  const contacts = (from = 0) => requests.slice(from).filter(({ port }) => port !== ports[0]);

  const browser = await chromium.launch().catch((error) => {
    throw new Error(`The browser did not start. Try: npx playwright install chromium\n${error.message}`);
  });
  closers.push(() => browser.close());
  const elsewhere = [];
  /** Open one of the oven's pages in a fresh browser profile. */
  const open = async (file, options = {}) => {
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, ...options });
    context.setDefaultTimeout(PATIENCE);
    context.on("request", (request) => {
      const { protocol, hostname, port } = new URL(request.url());
      if (protocol.startsWith("http") && !(["127.0.0.1", "localhost"].includes(hostname) && ports.includes(Number(port)))) elsewhere.push(request.url());
    });
    await context.addInitScript(watchPage);
    const page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`${oven}/${file}`);
    return page;
  };
  /** Wait until the page says "ready of total". */
  const counted = (page, ready, total) => page.waitForFunction(
    (words) => new RegExp(`\\b${words}\\b`).test(document.body.innerText.replace(/\s+/g, " ")), `${ready} of ${total}`,
  ).catch(() => { throw new Error(`The page never said "${ready} of ${total}".`); });
  const press = (page, name) => page.getByRole("button", { name, exact: true }).first().click();
  const sheet = (page) => page.getByRole("dialog");
  const questions = (page) => page.evaluate(() => window.sentToSites.filter((message) => message.type === "execute"));

  const board = await open("");
  await check("no recipe site is contacted before the visitor allows it", async () => {
    await counted(board, 2, 5);
    await board.waitForTimeout(500);
    assert.deepEqual(contacts(), []);
    await press(board, "Ask the cooks");
    await sheet(board).waitFor();
    await board.waitForTimeout(300);
    assert.deepEqual(contacts(), []);
  });

  await check('"Not now" contacts nobody and the plan stays as printed', async () => {
    await press(board, "Not now");
    await sheet(board).waitFor({ state: "hidden" });
    await board.waitForTimeout(500);
    assert.deepEqual(contacts(), []);
    await counted(board, 2, 5);
    assert.deepEqual(await questions(board), []);
  });

  await check('"Allow all" takes dinner from 2 of 5 to 5 of 5', async () => {
    await press(board, "Ask the cooks");
    await press(board, "Allow all");
    await counted(board, 5, 5);
    const asked = new Set(contacts().map(({ port }) => port));
    const agents = built.sites.slice(1).filter((site) => site.agent).map((site) => site.port);
    assert.deepEqual([...asked].sort(), agents, "the four sites with an agent, and not the fifth");
  });

  await check("a recipe site is sent a temperature and a wait, and nothing else", async () => {
    const sent = await questions(board);
    assert.ok(sent.length > 0);
    for (const message of sent) {
      assert.equal(message.name, "can_it_bend");
      assert.deepEqual(Object.keys(message.args).sort(), ["rest_min", "temp_c"]);
      assert.ok(Object.values(message.args).every(Number.isInteger));
      assert.deepEqual(Object.keys(message).sort(), ["args", "id", "name", "requestId", "slyData", "type"]);
      assert.deepEqual(message.slyData, {});
    }
    assert.deepEqual(contacts().filter(({ method, url }) => method !== "GET" || url.includes("?")), [], "plain reads of public files only");
  });
  const motion = await board.evaluate(() => window.framesWithMotion);
  await board.context().close();

  let address = "";
  await check("the publish page turns the sample into a ZIP, and uploads nothing", async () => {
    const from = requests.length;
    const page = await open("publish.html", { acceptDownloads: true });
    await press(page, "Use a sample");
    await page.getByLabel("Recipe", { exact: true }).fill(NEW_DISH);
    await page.getByLabel("Your site's name").fill("Pat's Plum & Pie");
    await page.getByLabel("Where will it live?").fill(`http://localhost:${guestPort}`);
    const [download] = await Promise.all([page.waitForEvent("download"), press(page, "Download my agent site")]);
    const files = unzip(readFileSync(await download.path()));
    assert.ok(files.has("index.html") && files.has("runtime/index.js") && files.has("kit/flex.mjs"));
    assert.ok(!files.has("flex.json"), "the table of settings is not published unless the author asks");
    for (const [name, body] of files) {
      const file = path.join(temp, "guest", name);
      assert.ok(file.startsWith(path.join(temp, "guest") + path.sep), name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, body);
    }
    address = (await page.locator("code").allInnerTexts()).find((text) => text.endsWith("_kitchen"));
    assert.equal(address, `http://localhost:${guestPort}/pats_plum_and_pie_kitchen`);
    assert.deepEqual(requests.slice(from).filter(({ port, method }) => port !== ports[0] || method !== "GET"), []);
    await page.context().close();
  });

  await check("that ZIP, on its own origin, joins the board after Allow and answers", async () => {
    for (const host of ["127.0.0.1", "::1"]) {
      const server = listen(http.createServer(handler(path.join(temp, "guest"))));
      const up = await new Promise((resolve) => { server.once("error", () => resolve(false)).listen(guestPort, host, () => resolve(true)); });
      if (up) closers.push(() => { server.closeAllConnections(); server.close(); });
    }
    const page = await open("");
    const from = requests.length;
    await page.getByText("Add a recipe site", { exact: true }).first().click();
    await page.getByLabel(/address of a recipe site/i).fill(address);
    await press(page, "Add it");
    await sheet(page).waitFor();
    assert.deepEqual(contacts(from), [], "nothing is sent before Allow");
    await press(page, "Allow");
    const dish = (name) => page.getByRole("switch", { name });
    await dish(NEW_DISH).waitFor({ state: "attached" });
    // Leave the new dish and the gratin, which has nobody to ask: only the new site can help.
    for (const name of ["Pull-apart seeded rolls", "Onion and cheese tart", "Honey-roast carrots", "Apple and oat crumble"]) await dish(name).uncheck({ force: true });
    await counted(page, 1, 2);
    await press(page, "Ask the cooks");
    await counted(page, 2, 2);
    const sent = await questions(page);
    assert.deepEqual(sent.map(({ name }) => name).slice(0, 2), ["get_recipe", "can_it_bend"]);
    assert.deepEqual([...new Set(contacts(from).map(({ port }) => port))], [guestPort], "only the new site was contacted");
    await page.context().close();
  });

  await check("the downloaded site answers on its own page, with no key", async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(PATIENCE);
    await page.goto(`http://localhost:${guestPort}/`);
    await page.getByLabel("Oven, °C").fill("180");
    await page.getByLabel("Wait, minutes").fill("80");
    await press(page, "Can it bend?");
    await page.getByText("I cannot wait 80 minutes. I can do 180 for 45 minutes, and I can wait 40.").waitFor();
    await page.close();
  });

  await check("with reduced motion the same dinner works and nothing is animated", async () => {
    const page = await open("", { reducedMotion: "reduce" });
    await counted(page, 2, 5);
    await press(page, "Ask the cooks");
    await press(page, "Allow all");
    await counted(page, 5, 5);
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.framesWithMotion), 0);
    assert.ok(motion > 0, "without the setting, this test does see motion");
    await page.context().close();
  });

  await check("no page error, and no request to any other server", async () => {
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(elsewhere, []);
  });
} catch (error) {
  failed += 1;
  console.log(`FAIL  the test could not run\n      ${error.message}`);
} finally {
  for (const close of closers.reverse()) await close();
  clearTimeout(watchdog);
}
console.log(`${failed ? `${failed} failed` : "All passed"} in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
process.exitCode = failed ? 1 : 0;
