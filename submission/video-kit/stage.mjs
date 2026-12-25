// The camera for the demo film: builds and serves the real site on free local ports,
// opens it in a real browser, and records it one frame at a time.
//
// Why one frame at a time: a slow computer cannot draw 30 smooth frames a second while it
// also records them. So the page's clock is held still, moved on by 1/30 second, drawn and
// photographed, 30 times for each second of film. The page, its code and its data are the
// real ones. Only the clock is ours.
//
// On Linux with Xvfb installed, the picture is the whole Chromium window, with its tabs and
// address bar. Anywhere else, the picture is the page alone.

import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const HERE = path.dirname(fileURLToPath(import.meta.url));
// ONE_OVEN_SOURCE lets a test film a copy of the project instead of this one.
export const ROOT = path.resolve(process.env.ONE_OVEN_SOURCE || path.join(HERE, "../.."));
export const FPS = 30;
export const SIZE = { width: 1920, height: 1080 };
const SCALE = 0.96; // lets the whole oven fit under the browser's tabs and address bar

const load = (file) => import(pathToFileURL(path.join(ROOT, file)).href);

/** Load Playwright, or say how to get it. */
export function chromium() {
  try {
    return createRequire(import.meta.url)("playwright").chromium;
  } catch {
    throw new Error("Playwright is missing. Run: npm install --no-save playwright && npx playwright install chromium");
  }
}

/** A new empty folder for this run. */
export function scratch() {
  return mkdtempSync(path.join(os.tmpdir(), "one-oven-video-"));
}

/** Remove a scratch folder. Windows sometimes needs a second try. */
export function tidy(folder) {
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

/** True when nothing listens on a port of this machine. */
function isFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
  });
}

/** The first port of seven free ones in a row: the six sites, and the one made in the film. */
async function freeBase() {
  for (let base = 8080; base < 9900; base += 20) {
    const ports = Array.from({ length: 7 }, (_, i) => base + i);
    if ((await Promise.all(ports.map(isFree))).every(Boolean)) return base;
  }
  throw new Error("No seven free ports in a row between 8080 and 9900.");
}

/** Build the site into a folder and serve it. */
export async function serveSite(folder) {
  const base = await freeBase();
  const dist = path.join(folder, "dist");
  const [{ build }, { serveAll }] = [await load("scripts/build.mjs"), await load("scripts/serve.mjs")];
  const result = await build({ out: dist, basePort: base, quiet: true });
  if (!result.ok) throw new Error(`The site does not build:\n${result.errors.join("\n")}`);
  const { close } = await serveAll(dist);
  return { oven: result.sites[0].origin, partners: result.partners, sparePort: base + 6, close };
}

/** Serve one unzipped agent site on its own origin, with the headers its own file asks for. */
export async function serveFolder(folder, port) {
  const { handler } = await load("scripts/serve.mjs");
  const servers = [];
  for (const host of ["127.0.0.1", "::1"]) {
    const server = http.createServer(handler(folder));
    const up = await new Promise((resolve) => {
      server.once("error", () => resolve(false));
      server.listen(port, host, () => resolve(true));
    });
    if (up) servers.push(server);
  }
  if (!servers.length) throw new Error(`Port ${port} was taken while the film was running.`);
  return () => Promise.all(servers.map((server) => new Promise((done) => {
    server.close(done);
    server.closeAllConnections();
  })));
}

/** Unpack a ZIP whose files are stored, which is how the publish page writes them. */
export function unzip(file, folder) {
  const data = readFileSync(file);
  let end = data.length - 22;
  while (end >= 0 && data.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error(`${file} is not a ZIP file.`);
  let at = data.readUInt32LE(end + 16);
  const names = [];
  for (let i = data.readUInt16LE(end + 10); i > 0; i -= 1) {
    const method = data.readUInt16LE(at + 10);
    const size = data.readUInt32LE(at + 20);
    const nameLength = data.readUInt16LE(at + 28);
    const start = data.readUInt32LE(at + 42);
    const name = data.toString("utf8", at + 46, at + 46 + nameLength);
    const target = path.join(folder, name);
    if (method !== 0) throw new Error(`${name} is compressed. This reader only knows stored files.`);
    if (!target.startsWith(folder + path.sep)) throw new Error(`${name} would leave the folder.`);
    if (!name.endsWith("/")) {
      const body = start + 30 + data.readUInt16LE(start + 26) + data.readUInt16LE(start + 28);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, data.subarray(body, body + size));
      names.push(name);
    }
    at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
  }
  return names;
}

/* ---- inside the page ---- */

/**
 * Runs in every page before its own code. Holds the page's timers and animations still and
 * moves them on by exactly one frame when asked. Draws the pointer, which a browser does not
 * include in its own pictures.
 */
function pageClock() {
  if (window !== window.top || window.stage) return;
  const real = { raf: window.requestAnimationFrame.bind(window), Date: window.Date, scrollIntoView: Element.prototype.scrollIntoView };
  const born = real.Date.now();
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  let frames = [];
  const add = (run, wait, every, args) => {
    timers.set(nextId, { at: now + Math.max(0, Number(wait) || 0), run: typeof run === "function" ? run : () => {}, every, args });
    return nextId++;
  };
  window.setTimeout = (run, wait, ...args) => add(run, wait, 0, args);
  window.setInterval = (run, wait, ...args) => add(run, wait, Math.max(4, Number(wait) || 0), args);
  window.clearTimeout = window.clearInterval = (id) => { timers.delete(id); };
  window.requestAnimationFrame = (run) => { frames.push({ id: nextId, run }); return nextId++; };
  window.cancelAnimationFrame = (id) => { frames = frames.filter((frame) => frame.id !== id); };
  window.Date = class extends real.Date {
    constructor(...args) { if (args.length) super(...args); else super(born + now); }
    static now() { return born + now; }
  };

  // Smooth scrolling normally runs on the browser's own clock, so do it on this one.
  const ease = (x) => x * x * x * (x * (x * 6 - 15) + 10);
  let glide = null;
  const scrollTo = (top, ms) => {
    const most = document.documentElement.scrollHeight - innerHeight;
    glide = { from: scrollY, to: Math.max(0, Math.min(most, top)), start: now, ms };
  };
  Element.prototype.scrollIntoView = function (options) {
    if (options?.behavior !== "smooth") return real.scrollIntoView.call(this, options);
    const box = this.getBoundingClientRect();
    const lift = options.block === "center" ? (innerHeight - box.height) / 2 : options.block === "end" ? innerHeight - box.height : 0;
    scrollTo(scrollY + box.top - lift, 1300);
  };

  const seen = new WeakSet();
  const pose = (ms) => {
    for (const motion of document.getAnimations()) {
      if (!seen.has(motion)) {
        seen.add(motion);
        const already = Math.min(Number(motion.currentTime) || 0, 1000 / 30);
        motion.pause();
        motion.currentTime = already;
      } else if (ms && motion.playState === "paused") {
        const next = Number(motion.currentTime) + ms;
        if (next >= motion.effect.getComputedTiming().endTime) motion.finish();
        else motion.currentTime = next;
      }
    }
  };

  /* The pointer: a plain arrow, and a ring that opens on each click. */
  let layer, arrow, ring, clicked = -1e9, place = { x: -99, y: -99, down: false };
  const shape = (parent, tag, attributes) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    parent.append(node);
    return node;
  };
  const front = () => {
    if (!layer?.isConnected) return;
    if (layer.matches(":popover-open")) layer.hidePopover();
    layer.showPopover();
  };
  const buildPointer = () => {
    if (layer?.isConnected || !document.body) return;
    layer = document.createElement("div");
    layer.popover = "manual"; // popovers and dialogs share the top layer, so the arrow can stay above both
    layer.setAttribute("aria-hidden", "true");
    Object.assign(layer.style, { position: "fixed", inset: "0", width: "100%", height: "100%", maxWidth: "none", maxHeight: "none", margin: "0", padding: "0", border: "0", background: "none", overflow: "hidden", pointerEvents: "none", outline: "none" });
    const svg = shape(layer, "svg", { width: "100%", height: "100%" });
    svg.style.display = "block";
    ring = shape(svg, "circle", { r: 0, fill: "#ffffff", "fill-opacity": 0.3, stroke: "#ffffff", "stroke-width": 3 });
    ring.style.filter = "drop-shadow(0 0 2px rgb(0 0 0 / .7))"; // the ring has to show on white too
    arrow = shape(svg, "path", { d: "M0 0 L0 27.5 L6.6 21.4 L10.9 31.4 L15.9 29.2 L11.6 19.4 L20.4 19.4 Z", fill: "#0b0f0d", stroke: "#ffffff", "stroke-width": 2.2, "stroke-linejoin": "round" });
    arrow.style.filter = "drop-shadow(0 2px 3px rgb(0 0 0 / .45))";
    document.body.append(layer);
    front();
  };
  const drawPointer = () => {
    buildPointer();
    if (!arrow) return;
    const age = (now - clicked) / 450;
    const open = age >= 0 && age < 1;
    arrow.setAttribute("transform", `translate(${place.x} ${place.y}) scale(${place.down ? 0.95 : 1.1})`);
    ring.setAttribute("cx", place.x + 1);
    ring.setAttribute("cy", place.y + 1);
    ring.setAttribute("r", open ? 7 + 24 * (1 - (1 - age) ** 3) : 0);
    ring.setAttribute("opacity", open ? 1 - age : 0);
  };
  new MutationObserver((changes) => {
    const isDialog = (node) => node.localName === "dialog";
    if (changes.some((change) => (change.type === "attributes" ? isDialog(change.target) : [...change.addedNodes].some(isDialog)))) front();
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] });

  const breathe = async () => { for (let i = 0; i < 12; i += 1) await null; };
  const drawn = () => new Promise((resolve) => real.raf(() => { pose(0); real.raf(() => real.raf(() => resolve())); }));

  window.stage = {
    /** Move the page on by `ms`, draw the pointer, and wait until the picture is on the screen. */
    async step(ms, pointer) {
      now += ms;
      pose(ms);
      for (let guard = 0; guard < 400; guard += 1) {
        const due = [...timers].filter(([, timer]) => timer.at <= now).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!due) break;
        const [id, timer] = due;
        if (timer.every) timer.at += timer.every; else timers.delete(id);
        try { timer.run(...timer.args); } catch (error) { console.error(error); }
        await breathe();
      }
      const waiting = frames;
      frames = [];
      for (const frame of waiting) { try { frame.run(now); } catch (error) { console.error(error); } }
      if (glide) {
        const x = Math.min(1, (now - glide.start) / glide.ms);
        window.scrollTo({ top: Math.round(glide.from + (glide.to - glide.from) * ease(x)), behavior: "instant" });
        if (x >= 1) glide = null;
      }
      if (pointer) place = pointer;
      drawPointer();
      document.documentElement?.style.setProperty("caret-animation", "manual"); // a blinking text cursor would flicker here
      pose(0);
      await drawn();
    },
    click() { clicked = now; },
    forgetClick() { clicked = -1e9; },
    scrollTo,
  };
}

/* ---- the camera ---- */

/** Start a virtual screen that keeps its picture in a file. Null where that is not possible. */
async function virtualScreen(folder) {
  if (process.platform !== "linux" || spawnSync("Xvfb", ["-help"], { stdio: "ignore" }).error) return null;
  const pictures = path.join(folder, "screen");
  mkdirSync(pictures, { recursive: true });
  for (let number = 90; number < 120; number += 1) {
    if (existsSync(`/tmp/.X${number}-lock`)) continue;
    const child = spawn("Xvfb", [`:${number}`, "-screen", "0", `${SIZE.width}x${SIZE.height}x24`, "-fbdir", pictures, "-nocursor", "-nolisten", "tcp"], { stdio: "ignore" });
    process.once("exit", () => child.kill()); // also when something goes wrong later
    const file = path.join(pictures, "Xvfb_screen0");
    for (let i = 0; i < 60 && child.exitCode === null; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (existsSync(file) && existsSync(`/tmp/.X11-unix/X${number}`)) return { display: `:${number}`, file, stop: () => child.kill() };
    }
    child.kill();
  }
  return null;
}

const smooth = (x) => x * x * x * (x * (x * 6 - 15) + 10); // starts and stops with no jerk

export class Stage {
  /** Open the browser on `url` and get ready to film into `file`. */
  static async open({ url, folder, file, tabs = true }) {
    const stage = new Stage();
    stage.frames = 0;
    stage.pointer = { x: 1180, y: 640, down: false };
    stage.move = null;
    stage.screen = tabs ? await virtualScreen(folder) : null;
    // The film never needs the outside network, so the browser gets none.
    const quiet = ["--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1", "--hide-scrollbars", "--hide-crash-restore-bubble", "--force-color-profile=srgb"];
    const options = stage.screen
      ? { headless: false, viewport: null, env: { ...process.env, DISPLAY: stage.screen.display }, args: [...quiet, `--window-size=${Math.round(SIZE.width / SCALE) + 4},${Math.round(SIZE.height / SCALE) + 4}`, "--window-position=0,0", `--force-device-scale-factor=${SCALE}`] }
      : { viewport: SIZE, args: quiet };
    stage.context = await chromium().launchPersistentContext(path.join(folder, "profile"), { ...options, acceptDownloads: true });
    await stage.context.addInitScript(pageClock);
    const empty = stage.context.pages()[0] ?? await stage.context.newPage();
    stage.page = empty;
    stage.page = await stage.load(url);
    await empty.close();
    if (stage.screen) {
      const header = Buffer.alloc(100);
      stage.eye = openSync(stage.screen.file, "r");
      readSync(stage.eye, header, 0, 100, 0);
      stage.offset = header.readUInt32BE(0) + header.readUInt32BE(76) * 12;
    }
    const input = stage.screen
      ? ["-f", "rawvideo", "-pix_fmt", "bgr0", "-s", `${SIZE.width}x${SIZE.height}`, "-framerate", String(FPS)]
      : ["-f", "image2pipe", "-c:v", "png", "-framerate", String(FPS)];
    stage.film = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...input, "-i", "-", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "6", "-pix_fmt", "yuv444p", file], { stdio: ["pipe", "inherit", "inherit"] });
    stage.film.on("error", () => { stage.broken = new Error("ffmpeg did not start. Is it installed?"); });
    stage.film.stdin.on("error", () => { stage.broken ??= new Error("ffmpeg stopped early."); });
    return stage;
  }

  /** Seconds of film so far. */
  get time() { return this.frames / FPS; }

  async picture() {
    if (this.screen) {
      const pixels = Buffer.allocUnsafe(SIZE.width * SIZE.height * 4);
      readSync(this.eye, pixels, 0, pixels.length, this.offset);
      return pixels;
    }
    this.sessions ??= new Map();
    if (!this.sessions.has(this.page)) this.sessions.set(this.page, await this.context.newCDPSession(this.page));
    const { data } = await this.sessions.get(this.page).send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true });
    return Buffer.from(data, "base64");
  }

  /** Film one frame. */
  async frame() {
    if (this.broken) throw this.broken;
    if (this.move) {
      const { from, to, start, frames, bow } = this.move;
      const x = Math.min(1, (this.frames + 1 - start) / frames);
      const go = smooth(x);
      this.pointer.x = from.x + (to.x - from.x) * go + bow.x * Math.sin(Math.PI * go);
      this.pointer.y = from.y + (to.y - from.y) * go + bow.y * Math.sin(Math.PI * go);
      if (x >= 1) this.move = null;
      await this.page.mouse.move(this.pointer.x, this.pointer.y);
    }
    await this.page.evaluate(([ms, pointer]) => window.stage.step(ms, pointer), [1000 / FPS, { ...this.pointer }]);
    if (!this.film.stdin.write(await this.picture())) await once(this.film.stdin, "drain");
    this.frames += 1;
  }

  /** Film until the clock of the film shows `seconds`. This is what keeps the script in time. */
  async until(seconds) {
    if (this.time > seconds + 0.02) throw new Error(`This part ran past ${seconds} s. The film is at ${this.time.toFixed(2)} s.`);
    while (this.frames < Math.round(seconds * FPS)) await this.frame();
  }

  /** Wait for a test in the page to be true without filming, and without moving the page's clock. */
  async settle(test) {
    for (let i = 0; i < 300; i += 1) {
      if (await this.page.evaluate(test)) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Waited 30 s for: ${String(test).slice(0, 160)}`);
  }

  /** Film until a test in the page is true, for at most `most` seconds. */
  async waitFor(test, most, argument) {
    const end = this.time + most;
    while (!(await this.page.evaluate(test, argument))) {
      if (this.time >= end) throw new Error(`Waited ${most} s of film for: ${String(test).slice(0, 160)}`);
      await this.frame();
    }
  }

  /** Where to point: a place inside an element, given as fractions of its size. */
  async spot(target, at = [0.5, 0.5]) {
    if (typeof target !== "string" && !target.boundingBox) return target;
    const node = typeof target === "string" ? this.page.locator(target).first() : target;
    const box = await node.boundingBox();
    if (!box) throw new Error(`Nothing to point at: ${target}`);
    return { x: box.x + box.width * at[0], y: box.y + box.height * at[1] };
  }

  /** Start moving the pointer to a target. It arrives after `seconds` of film. */
  async point(target, seconds, at) {
    const to = await this.spot(target, at);
    const from = { x: this.pointer.x, y: this.pointer.y };
    const far = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    const lean = Math.min(26, far * 0.05); // a hand does not move in a straight line
    this.move = { from, to, start: this.frames, frames: Math.max(1, Math.round(seconds * FPS)), bow: { x: (-(to.y - from.y) / far) * lean, y: ((to.x - from.x) / far) * lean } };
  }

  /** Move there, and film until the pointer has arrived. */
  async go(target, seconds, at) {
    await this.point(target, seconds, at);
    while (this.move) await this.frame();
  }

  /** Press the real mouse button where the pointer is. */
  async click({ count = 1, keys = [] } = {}) {
    const { mouse, keyboard } = this.page;
    for (const key of keys) await keyboard.down(key);
    await mouse.move(this.pointer.x, this.pointer.y);
    for (let i = 1; i <= count; i += 1) {
      this.pointer.down = true;
      await this.page.evaluate(() => window.stage.click());
      await mouse.down({ clickCount: i });
      for (let f = 0; f < 3; f += 1) await this.frame();
      this.pointer.down = false;
      await mouse.up({ clickCount: i });
    }
    for (const key of keys) await keyboard.up(key);
    await this.frame();
  }

  /** Hold the button down and drag to a target. */
  async drag(target, seconds, at) {
    this.pointer.down = true;
    await this.page.evaluate(() => window.stage.click());
    await this.page.mouse.down();
    await this.go(target, seconds, at);
    this.pointer.down = false;
    await this.page.mouse.up();
    await this.frame();
  }

  /** Type into the focused field, spread over `seconds`. */
  async type(text, seconds) {
    const start = this.frames;
    const frames = Math.max(1, Math.round(seconds * FPS));
    let done = 0;
    while (done < text.length) {
      const now = Math.min(text.length, Math.ceil((text.length * (this.frames + 1 - start)) / frames));
      for (; done < now; done += 1) await this.page.keyboard.type(text[done]);
      await this.frame();
    }
  }

  /** Start scrolling until `target` (an element, or pixels) is `gap` pixels under the top of the page area. */
  async scroll(target, seconds, gap = 0) {
    await this.page.evaluate(([to, ms, space]) => {
      const top = typeof to === "number" ? to : document.querySelector(to).getBoundingClientRect().top + scrollY - space;
      window.stage.scrollTo(top, ms);
    }, [target, seconds * 1000, gap]);
  }

  /** Cut to another tab. */
  async show(page) {
    this.page = page;
    this.move = null;
    await page.bringToFront();
    await page.evaluate(() => window.stage.forgetClick()); // a tab left just after a click must not finish its ring now
    await page.mouse.move(this.pointer.x, this.pointer.y);
    // Real time passes here, but no film time: the browser's own tab strip gets to settle.
    for (let i = 0; i < 3; i += 1) await page.evaluate((pointer) => window.stage.step(0, pointer), { ...this.pointer });
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  /** Open an address in a new tab, as a link would, so the page has the focus and not the address bar. */
  async load(url) {
    const [page] = await Promise.all([
      this.context.waitForEvent("page"),
      this.page.evaluate((address) => { window.open(address, "_blank", "noopener"); }, url),
    ]);
    page.on("pageerror", (error) => console.warn(`page error: ${error.message}`));
    await page.waitForURL(url, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    return page;
  }

  /** Let the browser save files under their own names, as it does for a visitor. Returns the folder. */
  async saveTo(folder) {
    mkdirSync(folder, { recursive: true });
    const session = await this.context.newCDPSession(this.page);
    await session.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: folder });
    return folder;
  }

  /** Finish the film file and close everything. */
  async close() {
    this.film?.stdin.end();
    if (this.film && this.film.exitCode === null && !this.broken) await once(this.film, "close");
    await this.context?.close().catch(() => {});
    if (this.eye !== undefined) closeSync(this.eye);
    this.screen?.stop();
  }
}
