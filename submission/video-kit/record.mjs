// Films the demo: node submission/video-kit/record.mjs
//
// Builds the site, serves it on this computer, uses it like a visitor does, and writes
// footage.mp4 (silent, 1080p, 30 frames a second). Nothing on screen is faked: every click
// is a real click on the real site, and every answer comes from the site it is shown for.
// One thing is slowed down. The recorder holds back each recipe site's first reply until the
// script gets to it, as a slow connection would, so a viewer has time to read. Without that,
// the four answers take about five seconds in all.
//
//   --until 24      stop after 24 seconds of film (for a quick look)
//   --out FILE      write somewhere else
//   --page-only     film the page without the browser's tabs and address bar

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { FPS, HERE, Stage, scratch, serveFolder, serveSite, tidy, unzip } from "./stage.mjs";
import { AGENTS, LENGTH, endOf } from "./words.mjs";

const MOST_BYTES = 7e6;

/** A sample recipe page, pasted in the film. Written for this demo and not kitchen-tested. */
const RECIPE = {
  "@context": "https://schema.org",
  "@type": "Recipe",
  name: "Lemon shortbread",
  description: "Plain lemon biscuits, cut in fingers. A sample recipe written for this demo.",
  publisher: { "@type": "Organization", name: "Little Tin" },
  recipeYield: "16 fingers",
  cookTime: "PT35M",
  recipeIngredient: ["200 g butter, soft", "100 g caster sugar", "300 g plain flour", "Zest of 1 lemon"],
  recipeInstructions: [
    { "@type": "HowToStep", text: "Heat the oven to 160 °C." },
    { "@type": "HowToStep", text: "Rub everything together and press the dough into a 20 cm tin." },
    { "@type": "HowToStep", text: "Bake for 35 minutes." },
    { "@type": "HowToStep", text: "Cut into fingers and cool in the tin for 90 minutes." },
  ],
};
const BEND = { temp_c: "180", minutes: "20", rest_max_min: "90" };
const LIMIT = "Over 180 the edges go too dark.";

/** When each site's first answer is let through, in the order the script tells them. */
const ANSWERS_AT = [["onion-tart", 26.9], ["roast-roots", 31.3], [null, 35.1], [null, 38.8]];

/** Just left of a block, so the pointer covers none of its words. */
const BESIDE = [-0.035, 0.42];

/** A dish's block in the oven, or its name in the row of dishes that were left out. */
const dish = (id) => `#dishes [data-dish="${id}"], #out-list [data-dish="${id}"]`;
const shelf = (count) => `#shelves label:has(input[value="${count}"])`;
const ready = (count) => [(want) => Number(document.querySelector("#ready")?.textContent) === want, 6, count];

/** Read the command line. */
function options(argv) {
  const found = { until: Infinity, out: path.join(HERE, "footage.mp4"), tabs: true };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--until") found.until = Number(argv[++i]);
    else if (argv[i] === "--out") found.out = path.resolve(argv[++i]);
    else if (argv[i] === "--page-only") found.tabs = false;
    else throw new Error(`Unknown option ${argv[i]}.`);
  }
  return found;
}

/** Hold back the first reply of each recipe site until its moment in the film. */
async function holdAnswers(stage, partners) {
  const asked = [];
  for (const partner of partners.filter((entry) => entry.network_url)) {
    const origin = new URL(partner.network_url).origin;
    await stage.context.route(`${origin}/agent-manifest.json`, async (route) => {
      if (!asked.includes(partner.dish)) {
        const [expected, seconds] = ANSWERS_AT[asked.length] ?? [null, 0];
        asked.push(partner.dish);
        if (expected && expected !== partner.dish) console.warn(`WARNING: the script talks about ${expected} here, but the page asked ${partner.dish}.`);
        while (stage.time < seconds && !stage.broken) await new Promise((resolve) => setTimeout(resolve, 5));
      }
      await route.continue();
    });
  }
}

/** The agents in a network file: the entries with instructions of their own. */
async function agentsOf(url) {
  const network = await (await fetch(url)).json();
  return network.tools.filter((tool) => tool.instructions).map((tool) => tool.name);
}

/** Where a piece of text sits on a plain text page. */
const findText = (page, text) => page.evaluate((wanted) => {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.data.indexOf(wanted);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at + wanted.lastIndexOf('"', wanted.length - 2) + 1);
    range.setEnd(node, at + wanted.length - 1);
    const box = range.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, top: box.y + scrollY };
  }
  return null;
}, text);

/** The film, scene by scene. Each scene ends on the second the script says it does. */
async function perform(stage, site, folder) {
  const board = stage.page;
  const { oven, partners, sparePort } = site;
  const names = await agentsOf(`${oven}/one_oven.network.json`);
  if (names.length !== AGENTS.count) console.warn(`WARNING: the script says ${AGENTS.word} agents, but the network file has ${names.length}: ${names.join(", ")}. Change AGENTS in words.mjs.`);

  // 1. The jam.
  await stage.until(1.9);
  await stage.go("#switches [data-dish]:nth-child(1)", 1, [0.55, 0.8]);
  await stage.go("#switches [data-dish]:last-child", 2.2, [0.55, 0.8]);
  await stage.until(5.4);
  await stage.go(".dinner-flag", 1, [0.2, 1.15]);
  await stage.until(7.6);
  await stage.go("#dial", 1, [0.63, 0.62]);
  await stage.until(9.6);
  await stage.go(dish("pull-apart-rolls"), 0.9, [0.5, 0.72]);
  await stage.until(10.9);
  await stage.go("#count", 1, [0.12, 1.02]);
  await stage.until(endOf("jam"));

  // 2. Ask, and read the permission sheet.
  await stage.go("#ask", 0.7, [0.6, 0.62]);
  await stage.until(14.8);
  await stage.click();
  await stage.waitFor(() => document.querySelector("dialog[open]"), 2);
  await stage.until(16);
  await stage.go("dialog[open] p", 0.8, [1.004, 0.3]);
  await stage.until(18.1);
  const rows = stage.page.locator("dialog[open] li");
  await stage.go(rows.nth(0), 0.7, [0.78, 0.5]);
  await stage.go(rows.nth(3), 1.1, [0.78, 0.5]);
  await stage.go("dialog[open] code", 0.9, [0.86, 0.2]);
  await stage.until(21.6);
  await stage.go(stage.page.locator("dialog[open] button", { hasText: /^allow/i }).first(), 0.8, [0.6, 0.62]);
  await stage.until(22.8);
  await stage.click();
  await stage.point({ x: 330, y: 600 }, 1.2);
  await stage.until(endOf("ask"));

  // 3. The answers.
  await stage.waitFor(...ready(3));
  await stage.until(28.2);
  await stage.go(dish("onion-tart"), 0.9, BESIDE);
  await stage.waitFor(...ready(4));
  await stage.until(32.4);
  await stage.go(dish("roast-roots"), 0.9, BESIDE);
  await stage.until(35.9);
  await stage.go(dish("potato-gratin"), 0.8, BESIDE);
  await stage.until(37.3);
  await stage.go('#switches [data-dish="potato-gratin"]', 0.9, [0.62, 0.85]); // "The Card Box, no agent"
  await stage.waitFor(...ready(5));
  await stage.go("#count", 0.9, [0.12, 1.02]);
  await stage.until(endOf("answers"));

  // 4. What left the page, and the fridge plan.
  await stage.go("#ask", 0.45, [0.6, 0.62]);
  await stage.click();
  await stage.until(43.7);
  const questions = stage.page.locator("#log li", { hasText: "can_it_bend" });
  await stage.go(questions.nth(0), 0.6, [0.72, 0.3]);
  await stage.go(questions.nth(3), 1.1, [0.72, 0.3]);
  await stage.until(46);
  await stage.go("#left-lead", 0.8, [0.75, 1]);
  await stage.until(49.3);
  await stage.go("#fridge-list li:nth-child(1)", 0.9, [1.01, 0.3]);
  await stage.go("#fridge-list li:last-child", 1.5, [1.01, 0.3]);
  await stage.until(52.2);
  await stage.scroll(0, 1);
  await stage.until(endOf("record"));

  // 5. One shelf fewer, and back.
  await stage.until(53.2);
  await stage.go(shelf(2), 0.8);
  await stage.click();
  await stage.point({ x: stage.pointer.x + 150, y: stage.pointer.y + 130 }, 0.7);
  await stage.waitFor(...ready(4));
  await stage.until(56.4);
  await stage.go("#out-list [data-dish]", 0.9, [1.05, 0.5]);
  await stage.until(58.4);
  await stage.go("#caption", 0.8, [0.32, 0.95]);
  await stage.until(60.3);
  await stage.go("#ask", 0.6, [0.6, 0.62]); // it says "Use 3 shelves" now
  await stage.click();
  await stage.waitFor(...ready(5));
  await stage.until(endOf("shelf"));

  // 6. The network file, then the assistant.
  const file = await stage.load(`${oven}/one_oven.network.json`);
  await file.evaluate(() => { document.querySelector("pre").style.zoom = 1.7; }); // larger text, so a viewer can read it
  await stage.show(file);
  await stage.until(62.6);
  const last = 68.6;
  for (const [i, name] of names.slice(0, 3).entries()) {
    const spot = await findText(file, `"name": "${name}"`);
    if (!spot) throw new Error(`The network file does not show ${name}.`);
    if (spot.y > 700 || spot.y < 100) {
      await stage.scroll(spot.top - 300, 1);
      await stage.until(stage.time + 1.05);
    }
    await stage.go(await findText(file, `"name": "${name}"`), 0.7);
    await stage.click({ count: 2 }); // a double click selects the name
    await stage.point({ x: stage.pointer.x + 330, y: stage.pointer.y + 24 }, 0.6);
    await stage.until(62.6 + ((last - 62.6) * (i + 1)) / Math.min(3, names.length));
  }
  await stage.until(69);
  await board.evaluate(() => document.querySelector("#assistant").scrollIntoView({ behavior: "instant", block: "start" }));
  await stage.show(board);
  await stage.go("#team", 0.9, [0.03, 1.02]);
  await stage.until(70.9);
  await stage.go("#ns-input", 0.9, [0.2, 0.6]);
  await stage.until(72);
  await stage.click();
  await stage.type("Dinner at 7:30, and leave out the crumble.", 1.8);
  await stage.until(74.4);
  await stage.go("#assistant-status", 0.8, [0.45, 1.05]);
  await stage.until(76.4);
  await stage.scroll(".publish-link", 1, 420);
  await stage.until(76.9);
  await stage.point({ x: 1500, y: 700 }, 0.5);
  await stage.until(77.4);
  await stage.go(".publish-link a", 0.42, [0.6, 0.62]);
  await stage.until(endOf("agents") - 0.15);
  const opened = stage.context.waitForEvent("page");
  await stage.click({ keys: ["ControlOrMeta"] }); // opens the link in a new tab, so the board keeps its plan
  await stage.until(endOf("agents"));

  // 7. A recipe page gets a site of its own.
  const publish = await opened;
  await publish.waitForLoadState("load");
  await stage.show(publish);
  await stage.until(78.7);
  await stage.go("#source", 0.8, [0.5, 0.35]);
  await stage.click();
  await stage.until(80.6);
  await publish.keyboard.insertText(JSON.stringify(RECIPE, null, 2)); // what a paste does
  await stage.until(82);
  if (!(await publish.locator("#row-1-temp_c").count())) {
    await stage.go("#add-row", 0.6, [0.6, 0.6]);
    await stage.click();
  }
  await stage.go("#row-1-temp_c", 0.7, [0.3, 0.6]);
  await stage.click();
  await stage.type(BEND.temp_c, 0.4);
  await publish.keyboard.press("Tab");
  await stage.type(BEND.minutes, 0.4);
  await publish.keyboard.press("Tab");
  await stage.type(BEND.rest_max_min, 0.4);
  await stage.go("#limit-text", 0.5, [0.4, 0.6]);
  await stage.click();
  await stage.type(LIMIT, 0.8);
  await stage.until(86);
  await slide(stage, "#ask-temp", Number(BEND.temp_c), 0.5, 1);
  await stage.until(88.7);
  await stage.go("#origin", 0.6, [0.35, 0.6]);
  await stage.click();
  await stage.type(`http://localhost:${sparePort}`, 0.7);
  await stage.go("#download", 0.5, [0.6, 0.6]);
  const saved = await stage.saveTo(path.join(folder, "downloads"));
  await stage.click();
  await stage.waitFor(() => /^saved/i.test(document.querySelector("#download-status").textContent.trim()), 3);
  await stage.until(91.6);
  const zipFile = readdirSync(saved).find((name) => name.endsWith(".zip"));
  if (!zipFile) throw new Error("The ZIP was not downloaded.");
  const made = path.join(folder, "agent-site");
  mkdirSync(made);
  unzip(path.join(saved, zipFile), made);
  site.closeMade = await serveFolder(made, sparePort);
  await stage.until(92.5);
  await stage.show(await stage.load(`http://localhost:${sparePort}/`));
  await stage.until(94.6);

  // The new site joins the oven.
  await board.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await stage.show(board);
  await stage.go(".add summary", 0.6);
  await stage.click();
  await stage.scroll(".drawer", 0.5, 620);
  await stage.until(stage.time + 0.5);
  await stage.go("#add-url", 0.4, [0.3, 0.6]);
  await stage.click();
  await board.keyboard.insertText(`http://localhost:${sparePort}`);
  await stage.go("#add-form button[type=submit]", 0.4);
  await stage.click();
  await stage.waitFor(() => document.querySelector("dialog[open]"), 2);
  await stage.until(98.1);
  await stage.go(stage.page.locator("dialog[open] button", { hasText: /^allow/i }).first(), 0.6);
  await stage.until(99);
  await stage.click();
  await stage.waitFor(() => Number(document.querySelector("#total")?.textContent) === 6, 5);
  await stage.until(endOf("publish"));

  // 8. The oven asks it.
  await stage.go(".add summary", 0.6, [0.7, 0.6]);
  await stage.click();
  await stage.scroll(0, 0.8);
  await stage.until(stage.time + 0.9);
  // The caption offers this when a dish is left out and its site, or another, can still be asked.
  const again = board.locator("#caption").getByText(/ask the cooks/i);
  await stage.go((await again.count()) ? again.last() : "#ask", 0.8, [0.6, 0.62]);
  await stage.until(103);
  await stage.click();
  await stage.point({ x: 330, y: 560 }, 1.3);
  await stage.waitFor(...ready(6));
  await stage.until(endOf("end"));
}

/** Drag a slider to a value. Aims, looks where it landed, and corrects. */
async function slide(stage, selector, value, reach, seconds) {
  const place = (at) => stage.page.evaluate(([one, want]) => {
    const input = document.querySelector(one);
    const box = input.getBoundingClientRect();
    const thumb = 20; // close enough: the value snaps to its step
    const share = ((want ?? Number(input.value)) - input.min) / (input.max - input.min);
    return { x: box.x + thumb / 2 + share * (box.width - thumb), y: box.y + box.height / 2 };
  }, [selector, at]);
  await stage.go(await place(null), reach);
  await stage.drag(await place(value), seconds);
  const got = await stage.page.evaluate((one) => Number(document.querySelector(one).value), selector);
  if (got !== value) console.warn(`WARNING: ${selector} is at ${got}, not ${value}.`);
}

/** Make the small final file. Two passes, so all of the allowed size goes to the scenes that need it. */
function encode(raw, out, seconds) {
  const rate = Math.min(2000, Math.floor((MOST_BYTES * 0.96 * 8) / seconds / 1000));
  const pass = (number, extra) => {
    const run = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", raw, "-an",
      "-vf", "scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p",
      "-c:v", "libx264", "-preset", "slow", "-tune", "animation", "-profile:v", "high", "-b:v", `${rate}k`, "-pass", String(number), "-passlogfile", `${raw}.log`,
      "-r", String(FPS), "-g", String(FPS * 4), "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", ...extra], { stdio: "inherit" });
    if (run.status !== 0) throw new Error("ffmpeg could not write the footage.");
  };
  pass(1, ["-f", "null", os.devNull]);
  pass(2, ["-movflags", "+faststart", out]);
  const { size } = statSync(out);
  console.log(`${path.basename(out)}: ${seconds.toFixed(1)} s, ${(size / 1e6).toFixed(2)} MB`);
  if (size > MOST_BYTES) throw new Error("The footage is over 7 MB.");
}

const { until, out, tabs } = options(process.argv.slice(2));
const folder = scratch();
const started = Date.now();
let site, stage;
try {
  site = await serveSite(folder);
  console.log(`Serving ${site.oven}`);
  const raw = path.join(folder, "raw.mkv");
  stage = await Stage.open({ url: `${site.oven}/`, folder, file: raw, tabs });
  await stage.settle(() => {
    const status = document.querySelector("#assistant-status")?.textContent ?? "ready";
    return document.querySelector("#dishes [data-dish]") && !/connecting|loading/i.test(status);
  });
  await holdAnswers(stage, site.partners);
  const film = stage;
  const frame = film.frame.bind(film);
  film.frame = async () => {
    if (film.time >= until) throw Object.assign(new Error("stop"), { stop: true });
    await frame();
    if (film.frames % (FPS * 10) === 0) console.log(`${film.time} s of ${Math.min(until, LENGTH)} s filmed (${Math.round((Date.now() - started) / 1000)} s)`);
  };
  await perform(film, site, folder).catch((error) => { if (!error.stop) throw error; });
  await film.close();
  stage = null;
  if (!existsSync(raw)) throw new Error("No film was written.");
  encode(raw, out, film.time);
  console.log(`Done: ${out}`);
} finally {
  await stage?.close();
  await site?.closeMade?.();
  await site?.close();
  tidy(folder);
}
