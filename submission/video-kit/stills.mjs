// Makes the three screenshots and the thumbnail: node submission/video-kit/stills.mjs
// The screenshots are the real site in a real browser. The thumbnail is a drawing.

import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { HERE, ROOT, SIZE, chromium, scratch, serveSite, tidy } from "./stage.mjs";

const outFolder = process.argv[2] ? path.resolve(process.argv[2]) : path.join(HERE, "..");
const MOST_BYTES = 5e6;

/** The thumbnail, 1500 x 1000, drawn with the site's own font, colours and oven. */
function thumbnail() {
  const font = readFileSync(path.join(ROOT, "sites/oven/fonts/archivo-latin-variable.woff2")).toString("base64");
  const red = "#d63a12", orange = "#f58220", yellow = "#ffcb3d", ink = "#14201b";
  // Five dishes, packed on three shelves up to the dinner line. Left and width in % of the glass.
  const dishes = [
    [0, 4, 37, "Crumble", red, "#fff"], [0, 42.2, 45.8, "Carrots", orange, ink],
    [1, 16, 43, "Tart", orange, ink], [1, 60.2, 27.8, "Rolls", yellow, ink],
    [2, 31, 57, "Gratin", red, "#fff"],
  ];
  const chrome = "linear-gradient(180deg,#f7faf9 0%,#c9d2ce 22%,#808c87 48%,#edf2f0 56%,#a7b2ad 82%,#69746f 100%)";
  return `<!doctype html><meta charset="utf-8"><style>
    @font-face { font-family: Archivo; src: url(data:font/woff2;base64,${font}) format("woff2"); font-weight: 100 900; font-stretch: 62% 125%; }
    * { box-sizing: border-box; margin: 0; }
    body { width: 1500px; height: 1000px; background: #dbe8e0; font-family: Archivo; color: ${ink}; overflow: hidden; padding: 58px 62px 0; }
    h1 { font-size: 236px; font-weight: 900; font-stretch: 125%; letter-spacing: -.045em; line-height: .8; white-space: nowrap; margin-left: -11px; }
    .door { position: relative; margin-top: 52px; height: 760px; border: 7px solid ${ink}; border-radius: 54px; background: #eef6f1; padding: 92px 30px 0; }
    .handle { position: absolute; left: 6%; right: 6%; top: 32px; height: 34px; border-radius: 20px; border: 3px solid ${ink}; background: ${chrome}; }
    .glass { position: relative; height: 700px; border: 7px solid ${ink}; border-radius: 32px; overflow: hidden; background: radial-gradient(ellipse 80% 90% at 60% 70%, #5a1c0a, #0a0f0d 78%); }
    .rail { position: absolute; left: 0; right: 0; height: 13px; background: ${chrome}; }
    .dish { position: absolute; height: 150px; border-radius: 14px; padding: 0 0 0 28px; display: flex; align-items: center; font-size: 84px; font-weight: 800; font-stretch: 78%; letter-spacing: -.01em;
      box-shadow: 0 0 60px -8px var(--heat), inset 0 5px 0 #ffffff55, inset 0 -7px 0 #00000026; background: var(--heat); }
    .dinner { position: absolute; left: 88.6%; top: 0; bottom: 0; width: 13px; background: linear-gradient(90deg,#f7faf9,#808c87 50%,#edf2f0 60%,#69746f); }
    .time { position: absolute; left: 90.6%; top: 30px; font-size: 52px; font-weight: 850; font-stretch: 90%; color: #fff; }
  </style><h1>One Oven</h1><div class="door"><div class="handle"></div><div class="glass">
    ${[0, 1, 2].map((i) => `<div class="rail" style="top:${182 + i * 174}px"></div>`).join("")}
    ${dishes.map(([row, left, width, name, heat, on]) => `<div class="dish" style="left:${left}%;width:${width}%;top:${32 + row * 174}px;--heat:${heat};color:${on}">${name}</div>`).join("")}
    <div class="dinner"></div><div class="time">7:00</div>
  </div></div>`;
}

const folder = scratch();
let site, browser;
try {
  site = await serveSite(folder);
  browser = await chromium().launch();
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 2 });
  const save = async (page, name) => {
    const file = path.join(outFolder, name);
    await page.screenshot({ path: file });
    const { size } = statSync(file);
    if (size > MOST_BYTES) throw new Error(`${name} is over 5 MB.`);
    console.log(`${name}: ${(size / 1e6).toFixed(2)} MB`);
  };
  const settled = (page) => page.evaluate(() => Promise.all(document.getAnimations().map((motion) => motion.finished.catch(() => {}))));

  const board = await context.newPage();
  await board.goto(`${site.oven}/`);
  await board.waitForSelector("#dishes [data-dish]");
  await board.evaluate(() => document.fonts.ready.then(() => {}));
  await board.waitForTimeout(1800); // the dishes shake once after the page opens
  await save(board, "screenshot-1-before.png");

  await board.click("#ask");
  await board.locator("dialog[open] button", { hasText: /^allow/i }).first().click();
  await board.waitForFunction(() => document.querySelector("#ready").textContent === document.querySelector("#total").textContent && !document.querySelector("#ask").disabled, null, { timeout: 30000 });
  await board.mouse.move(5, 5);
  await board.waitForTimeout(1500);
  await settled(board);
  await save(board, "screenshot-2-after.png");

  const publish = await context.newPage();
  await publish.goto(`${site.oven}/publish.html`);
  await publish.click("#use-sample");
  await publish.mouse.move(5, 5);
  await publish.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); });
  await publish.waitForTimeout(500);
  await settled(publish);
  await save(publish, "screenshot-3-publish.png");

  const drawing = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  await drawing.setContent(thumbnail());
  await drawing.evaluate(() => document.fonts.ready.then(() => {}));
  const cut = await drawing.evaluate(() => [...document.querySelectorAll("h1, .time")].some((node) => {
    const words = document.createRange();
    words.selectNodeContents(node);
    return words.getBoundingClientRect().right > (node.parentElement === document.body ? 1440 : node.parentElement.getBoundingClientRect().right - 8);
  }));
  if (cut) throw new Error("Some words on the thumbnail are cut off.");
  await save(drawing, "thumb.png");
} finally {
  await browser?.close();
  await site?.close();
  tidy(folder);
}
