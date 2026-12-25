// Tests for the recipe reader, the site writer, the ZIP writer, the build and the server.
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LIMITS, canItBend, validateFlex } from "../kit/flex.mjs";
import { dishId, fromJsonLd, makeSite, networkName } from "../kit/site.mjs";
import { crc32, zip } from "../kit/zip.mjs";
import { build, fillTokens } from "../scripts/build.mjs";
import { headersFor, parseHeaders, serveAll } from "../scripts/serve.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AGENT_BLOGS = ["crust-and-crumb", "allium-house", "rootbound", "warm-spoon"];
const PRINTED = {
  "crust-and-crumb": [220, 20, 15], "allium-house": [200, 35, 10], rootbound: [200, 45, 5], "warm-spoon": [180, 40, 15], "card-box": [180, 60, 10],
};
const BENDS = {
  "crust-and-crumb": [[200, 25, 20], [180, 30, 30]], "allium-house": [[180, 45, 40]], rootbound: [[220, 35, 10], [180, 55, 20]], "warm-spoon": [[160, 55, 45], [180, 40, 75]],
};
const triple = ({ temp_c, minutes, rest_max_min }) => [temp_c, minutes, rest_max_min];
const source = (id, file) => readFileSync(path.join(ROOT, "blogs", id, file), "utf8");

let temp;
let built;
before(async () => {
  temp = mkdtempSync(path.join(os.tmpdir(), "one-oven-"));
  built = await build({ out: path.join(temp, "dist"), basePort: 20000 + Math.floor(Math.random() * 20000), quiet: true });
});
after(() => rmSync(temp, { recursive: true, force: true }));

// ---------------------------------------------------------------- reading recipe pages

test("each sample page has a schema.org Recipe that matches the page's own words", () => {
  for (const [id, printed] of Object.entries(PRINTED)) {
    const page = source(id, "recipe.html");
    const recipe = fromJsonLd(page);
    assert.deepEqual(triple(recipe.printed), printed, id);
    assert.deepEqual(recipe.warnings, [], id);
    const visible = page.slice(page.indexOf("<body"));
    for (const line of [recipe.name, ...recipe.ingredients, ...recipe.steps, ...recipe.notes]) {
      assert.ok(visible.includes(line), `${id} does not show: ${line}`);
    }
    assert.match(visible, /sample recipe site made for the/);
    assert.match(visible, /not been tested in a kitchen/);
  }
});

test("each flex.json is valid, matches its page and holds the agreed settings", () => {
  for (const id of AGENT_BLOGS) {
    const flex = JSON.parse(source(id, "flex.json").replace(/\{\{\w+\}\}/, "https://example.com"));
    assert.deepEqual(validateFlex(flex), { ok: true, errors: [] }, id);
    assert.deepEqual(triple(flex.printed), PRINTED[id]);
    assert.deepEqual(flex.bends.map(triple), BENDS[id]);
    const recipe = fromJsonLd(source(id, "recipe.html"));
    assert.equal(flex.name, recipe.name);
    assert.equal(flex.site, recipe.site);
  }
});

test("fromJsonLd reads @graph, sections, tips, entities and list types", () => {
  const recipe = fromJsonLd({
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", name: "Tom &amp; Oven" },
      {
        "@type": ["Recipe", "NewsArticle"], name: "Leek &#38; <b>potato</b> bake", cookTime: "PT1H5M", recipeYield: ["4", "4 servings"],
        recipeIngredient: ["2&nbsp;leeks"],
        recipeInstructions: [{ "@type": "HowToSection", name: "Bake", itemListElement: [
          { "@type": "HowToStep", text: "Heat the oven to 190°C (170°C fan)." },
          { "@type": "HowToStep", text: "Bake, then leave to stand for 5 to 12 minutes." },
          { "@type": "HowToTip", text: "Slice the leeks the day before." },
        ] }],
      },
    ],
  });
  assert.equal(recipe.name, "Leek & potato bake");
  assert.equal(recipe.site, "Tom & Oven");
  assert.equal(recipe.makes, "4 servings");
  assert.deepEqual(recipe.ingredients, ["2 leeks"]);
  assert.deepEqual(recipe.printed, { temp_c: 190, minutes: 65, rest_max_min: 10 });
  assert.deepEqual(recipe.notes, ["Slice the leeks the day before."]);
  assert.equal(recipe.steps.length, 2);
});

test("fromJsonLd reads Fahrenheit and times in the steps, and says it did", () => {
  const recipe = fromJsonLd(JSON.stringify([{ "@type": "Recipe", name: "Bake", recipeInstructions: "Preheat to 400 degrees F.\nBake for 30 to 33 minutes." }]));
  assert.deepEqual(recipe.printed, { temp_c: 200, minutes: 35, rest_max_min: 0 });
  assert.equal(recipe.warnings.length, 4);
  assert.match(recipe.warnings.join(" "), /400 F/);
  assert.equal(recipe.steps.length, 2);
});

test("fromJsonLd leaves gaps empty and never throws on bad input", () => {
  const gas = fromJsonLd({ "@type": "Recipe", name: "Old card", recipeInstructions: ["Bake at gas mark 6 until done."] });
  assert.deepEqual(gas.printed, { temp_c: null, minutes: null, rest_max_min: 0 });
  assert.match(gas.warnings.join(" "), /gas mark/);
  for (const input of ["", "<html><body>Hello</body></html>", "{broken", "[]", {}, null, '<script type="application/ld+json">{"a":</script>']) {
    const result = fromJsonLd(input);
    assert.equal(result.name, "");
    assert.ok(result.warnings.length > 0);
  }
});

// ------------------------------------------------------------------- writing the site

const FLEX = { flex_version: 1, dish: "bake", name: "Leek bake", site: "x", url: "https://x.example/", printed: { temp_c: 200, minutes: 30, rest_max_min: 5 }, bends: [] };
const RECIPE = { name: "Leek bake", site: "", printed: FLEX.printed, ingredients: ["2 leeks"], steps: ["Bake it."], warnings: [] };

test("makeSite escapes what an author pastes", () => {
  const evil = '</script><script>alert(1)</script>"${x}';
  const files = makeSite({
    recipe: { ...RECIPE, ingredients: [evil], steps: [evil], notes: [evil] }, flex: { ...FLEX, name: evil }, network: "evil_kitchen", brand: `A ${evil}`,
    origin: "https://x.example", theme: { primary: "red;} body{display:none", paper: "#fff" },
  });
  const page = files.get("index.html");
  assert.ok(!page.includes("<script>alert"));
  assert.ok(!files.get("recipe-agent.css").includes("display:none"));
  assert.ok(!files.get("evil_kitchen.hocon").includes("${"));
  const again = fromJsonLd(page);
  assert.equal(again.ingredients.length, 1);
});

test("makeSite refuses a bad network name, site name or address", () => {
  const good = { recipe: RECIPE, flex: FLEX, network: "a_kitchen", brand: "A", origin: "https://a.example" };
  assert.throws(() => makeSite({ ...good, network: "../x" }), /network name/);
  assert.throws(() => makeSite({ ...good, brand: "<>" }), /needs a name/);
  assert.throws(() => makeSite({ ...good, origin: "not a url" }));
  assert.equal(networkName("Crust & Crumb"), "crust_and_crumb_kitchen");
  assert.equal(networkName("7 Köche!"), "koche_kitchen");
  assert.equal(networkName("Pat's Plum & Pie"), "pats_plum_and_pie_kitchen");
  assert.equal(networkName("Pat\u2019s Plum & Pie"), "pats_plum_and_pie_kitchen");
  assert.equal(networkName("///"), "my_recipe_kitchen");
});

test("a long recipe name keeps its full id, from the kit to the answer", async () => {
  const name = "Slow-roasted heritage tomato and caramelised red onion tarte tatin with thyme";
  const dish = "slow-roasted-heritage-tomato-and-caramelised-red-onion-tarte-tatin-with-thyme";
  assert.equal(dishId(name), dish);
  const files = makeSite({ recipe: { ...RECIPE, name }, flex: { ...FLEX, dish: dishId(name), name }, network: "long_kitchen", brand: "Long", origin: "https://long.example" });
  const file = path.join(temp, "long-recipe.mjs");
  writeFileSync(file, files.get("recipe-data.js"));
  const { flex } = (await import(pathToFileURL(file))).RECIPE;
  assert.deepEqual(validateFlex(flex), { ok: true, errors: [] });
  assert.equal(flex.name, name);
  assert.equal(canItBend(flex, { temp_c: 200, rest_min: 5 }).dish, dish);
});

test("makeSite never writes a site One Oven would refuse", () => {
  const good = { recipe: RECIPE, flex: FLEX, network: "a_kitchen", brand: "A", origin: "https://a.example" };
  assert.throws(() => makeSite({ ...good, flex: { ...FLEX, name: "n".repeat(LIMITS.name + 1) } }), /cannot be published yet\. name has 101 characters\. Use 100 or fewer\./);
  assert.throws(() => makeSite({ ...good, brand: "s".repeat(LIMITS.site + 1) }), /site has 61 characters/);
  assert.throws(() => makeSite({ ...good, flex: { ...FLEX, dish: "a".repeat(LIMITS.dish + 1) } }), /dish has 101 characters/);
  assert.throws(() => makeSite({ ...good, flex: { ...FLEX, printed: { temp_c: 300, minutes: 30, rest_max_min: 5 } } }), /printed\.temp_c must be/);
  // Each "&" becomes "and", so an id can grow past its limit. It loses whole words then.
  const long = dishId("ham & egg ".repeat(12));
  assert.ok(long.length <= LIMITS.dish && /^ham-and-egg-.*[a-z]$/.test(long) && !long.includes("--"), long);
  assert.equal(dishId("x".repeat(300)).length, LIMITS.dish);
  assert.equal(dishId("Pat's 1st pie!"), "pats-1st-pie");
  assert.equal(dishId("\u0643\u0639\u0643\u0629"), "");
});

test("makeSite publishes the table of settings only when the author asks for it", () => {
  const flex = { ...FLEX, bends: [{ temp_c: 180, minutes: 40, rest_max_min: 35 }] };
  const make = (more) => makeSite({ recipe: RECIPE, flex, network: "a_kitchen", brand: "A", origin: "https://a.example", ...more });
  const quiet = make({});
  assert.ok(!quiet.has("flex.json"));
  for (const [file, text] of quiet) assert.ok(!text.includes("flex.json"), file);
  assert.doesNotMatch(quiet.get("index.html"), /Settings this recipe allows|up to 35 min/);
  // A static site still has to carry the settings, and the docs say so.
  assert.match(quiet.get("recipe-data.js"), /"rest_max_min": 35/);
  const open = make({ publishTable: true });
  assert.deepEqual(JSON.parse(open.get("flex.json")).bends, flex.bends);
  assert.match(open.get("index.html"), /<link rel="alternate"[^>]*href="flex\.json">/);
  assert.match(open.get("index.html"), /Settings this recipe allows[\s\S]*up to 35 min/);
  assert.match(open.get("_headers"), /\/flex\.json\n  Access-Control-Allow-Origin: \*/);
});

test("makeSite keeps the author's own page and adds the two sections once", () => {
  const page = `<!doctype html><html><head><title>t</title></head><body><main><h1>Mine $& $1</h1></main><footer>end</footer></body></html>`;
  const out = makeSite({ recipe: RECIPE, flex: FLEX, network: "a_kitchen", brand: "A", origin: "https://a.example", page }).get("index.html");
  assert.ok(out.includes("<h1>Mine $& $1</h1>"));
  assert.equal(out.split('id="ask-recipe"').length, 2);
  assert.ok(out.indexOf('id="agent-app"') < out.indexOf("</main>"));
  assert.ok(out.indexOf("ask-recipe.js") < out.indexOf("</head>"));
});

test("the page's actions and the shared actions give the same answers", async () => {
  const folder = path.join(built.dist, "allium-house");
  const collect = async (file) => {
    const list = [];
    (await import(pathToFileURL(path.join(folder, file)))).registerActions({ register: (action) => list.push(action) });
    return list;
  };
  const page = await collect("site-actions.js");
  const shared = await collect("bridge/bridge-actions.js");
  assert.deepEqual(page.map((action) => action.name), ["get_recipe", "can_it_bend"]);
  assert.deepEqual(shared.map((action) => [action.name, action.effect, action.availability, action.callerOrigins]), [["get_recipe", "read", "bridge", ["*"]], ["can_it_bend", "read", "bridge", ["*"]]]);
  const ask = { temp_c: 180, rest_min: 30 };
  assert.deepEqual(page[1].execute(ask), shared[1].execute(ask));
  assert.equal(page[1].execute(ask).answer, "yes");
  assert.deepEqual(page[1].execute(ask).offer, { temp_c: 180, minutes: 45, rest_max_min: 40 });
  assert.deepEqual(page[1].inputSchema.properties.temp_c.minimum, 100);
  const recipe = shared[0].execute({});
  assert.equal(recipe.dish, "onion-tart");
  assert.equal(recipe.steps.length, 7);
});

// ------------------------------------------------------------------------------ build

test("the build passes the official network check for every agent site", () => {
  assert.deepEqual(built.errors, []);
  for (const id of AGENT_BLOGS) {
    assert.ok(!built.warnings.some((line) => line.startsWith(id)), built.warnings.join("\n"));
  }
});

test("a recipe agent copies its link from the result and never builds one", () => {
  for (const id of AGENT_BLOGS) {
    const folder = path.join(built.dist, id);
    const file = readdirSync(folder).find((name) => name.endsWith("_kitchen.network.json"));
    const { tools } = JSON.parse(readFileSync(path.join(folder, file), "utf8"));
    assert.match(tools[0].instructions, /result's url field, copied exactly/, id);
  }
});

test("no origin token is left in any built text file, and the Card Box has no agent files", () => {
  for (const site of built.sites) {
    for (const file of readdirSync(path.join(built.dist, site.id), { recursive: true })) {
      if (file.startsWith("runtime") || !/\.(html|m?js|json|css|hocon)$/.test(file)) continue;
      assert.ok(!/\{\{(ORIGIN_[A-Z_]+|REPO_URL)\}\}/.test(readFileSync(path.join(built.dist, site.id, file), "utf8")), `${site.id}/${file}`);
    }
  }
  assert.deepEqual(readdirSync(path.join(built.dist, "card-box")), ["index.html"]);
});

test("the source link is filled from sites.config.json", () => {
  const { repo } = JSON.parse(readFileSync(path.join(ROOT, "sites.config.json"), "utf8"));
  const page = readFileSync(path.join(built.dist, "oven/publish.html"), "utf8");
  assert.ok(page.includes(`<a data-repo href="${repo}" hidden>`));
  assert.equal(fillTokens('<a data-repo href="{{REPO_URL}}">', [], "https://example.com/x"), '<a data-repo href="https://example.com/x">');
});

test("the sample sites do not publish their table of settings", () => {
  for (const id of AGENT_BLOGS) assert.ok(!existsSync(path.join(built.dist, id, "flex.json")), id);
});

test("partners.json lists the five dishes as printed", () => {
  const partners = JSON.parse(readFileSync(path.join(built.dist, "oven/partners.json"), "utf8"));
  assert.deepEqual(Object.fromEntries(partners.map((entry) => [entry.id, triple(entry.printed)])), PRINTED);
  assert.equal(partners.find((entry) => entry.id === "card-box").network_url, null);
  assert.match(partners[1].network_url, /^http:\/\/localhost:\d+\/allium_house_kitchen$/);
  const runtime = JSON.parse(readFileSync(path.join(built.dist, "oven/runtime-files.json"), "utf8"));
  assert.ok(runtime.includes("index.js") && runtime.includes("generated/agent-runner.bundle.js"));
});

test("a live build uses workers.dev addresses and writes deploy configs", async () => {
  const live = await build({ live: "demo-name", out: path.join(temp, "live"), quiet: true });
  assert.deepEqual(live.errors, []);
  const { RECIPE: made } = await import(pathToFileURL(path.join(live.dist, "allium-house/recipe-data.js")));
  assert.equal(made.flex.url, "https://one-oven-allium-house.demo-name.workers.dev/");
  const config = JSON.parse(readFileSync(path.join(live.dist, "allium-house.wrangler.jsonc"), "utf8").replace(/^\/\/.*\n/, ""));
  assert.equal(config.name, "one-oven-allium-house");
  assert.equal(config.assets.directory, "./allium-house");
  await assert.rejects(build({ live: "Bad/Name", out: path.join(temp, "bad"), quiet: true }), /subdomain/);
});

// ------------------------------------------------------------------------------ serve

test("the server sends CORS on agent files only, the worker policy, and never blocks the bridge", async () => {
  const running = await serveAll(built.dist);
  try {
    const blog = running.sites.find((site) => site.id === "allium-house").origin;
    const head = async (file) => fetch(blog + file, { method: "HEAD" });
    for (const file of ["/agent-manifest.json", "/allium_house_kitchen.network.json", "/links.json", "/agent-mcp.json", "/.well-known/nsdeploy.json", "/.well-known/nsdeploy-agent.json"]) {
      const response = await head(file);
      assert.equal(response.status, 200, file);
      assert.equal(response.headers.get("access-control-allow-origin"), "*", file);
      assert.match(response.headers.get("content-type"), /^application\/json/);
    }
    assert.equal((await head("/flex.json")).status, 404);
    for (const file of [`${blog}/allium_house_kitchen.hocon`, `${running.sites[0].origin}/one_oven.hocon`]) {
      const response = await fetch(file, { method: "HEAD" });
      assert.equal(response.status, 200, file);
      assert.equal(response.headers.get("access-control-allow-origin"), "*", file);
      assert.equal(response.headers.get("content-type"), "text/plain; charset=utf-8", file);
    }
    const page = await head("/");
    assert.equal(page.headers.get("access-control-allow-origin"), null);
    assert.match(page.headers.get("content-security-policy"), /script-src 'self'/);
    assert.match((await head("/runtime/sandbox-worker.js")).headers.get("content-security-policy"), /connect-src 'none'/);
    const bridge = await head("/bridge/action-bridge.html");
    assert.equal(bridge.status, 200);
    assert.equal(bridge.headers.get("x-frame-options"), null);
    assert.doesNotMatch(bridge.headers.get("content-security-policy") ?? "", /frame-ancestors/);
    assert.equal((await head("/%2e%2e%2foven/index.html")).status >= 400, true);
    assert.equal((await head("/_headers")).status, 404);
    assert.equal((await fetch(blog, { method: "POST" })).status, 405);
    const manifest = `${blog}/allium_house_kitchen`;
    // Not spawnSync: that would stop this process, and the server in it, from answering.
    const check = await new Promise((resolve) => execFile(process.execPath, [path.join(ROOT, "vendor/agentify-website/scripts/check_partner.mjs"), manifest, "--origin", running.sites[0].origin], (error, stdout, stderr) => resolve({ code: error?.code ?? 0, text: stdout + stderr })));
    assert.equal(check.code, 0, check.text);
  } finally {
    await running.close();
  }
});

test("_headers rules match exact paths and a trailing star", () => {
  const rules = parseHeaders("# note\n/a.json\n  X-One: 1\n/b/*\n  X-Two: a: b\n");
  assert.deepEqual(headersFor(rules, "/a.json"), { "X-One": "1" });
  assert.deepEqual(headersFor(rules, "/b/c"), { "X-Two": "a: b" });
  assert.deepEqual(headersFor(rules, "/a.json.map"), {});
});

// -------------------------------------------------------------------- ZIP and command

test("zip writes a file that other tools can open", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  const file = path.join(temp, "t.zip");
  writeFileSync(file, zip(new Map([["a.txt", "hello"], ["b/ü.bin", new Uint8Array([0, 255, 7])], ["empty.txt", ""]])));
  for (const name of ["../x", "/x", "a//b", "a\\b", ""]) assert.throws(() => zip(new Map([[name, ""]])), /safe path/);
  // On Windows "python3" can be a stand-in that only opens the Store, so ask each name for its version first.
  const python = ["python3", "python", "py"].find((name) => /^Python 3/.test(spawnSync(name, ["--version"], { encoding: "utf8" }).stdout ?? ""));
  if (!python) return; // No Python here: the CRC check above still ran.
  const read = spawnSync(python, ["-I", "-X", "utf8", "-c", "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(z.testzip(), z.namelist(), z.read('a.txt'), list(z.read('b/ü.bin')))", file], { encoding: "utf8" });
  assert.equal(read.stdout.trim(), "None ['a.txt', 'b/ü.bin', 'empty.txt'] b'hello' [0, 255, 7]", read.stderr);
});

test("the command line turns a bare JSON-LD file into a site that passes the official check", () => {
  const cli = (...args) => spawnSync(process.execPath, [path.join(ROOT, "kit/cli.mjs"), ...args], { encoding: "utf8" });
  const page = path.join(temp, "recipe.json");
  const flexFile = path.join(temp, "flex.json");
  writeFileSync(page, JSON.stringify({ "@type": "Recipe", name: "Leek bake", publisher: { name: "Leek Street" }, cookTime: "PT30M", recipeIngredient: ["2 leeks"], recipeInstructions: ["Heat the oven to 200 C.", "Bake for 30 minutes.", "Rest for 5 minutes."] }));
  const draft = cli("read", page);
  assert.equal(draft.status, 0, draft.stderr);
  const flex = JSON.parse(draft.stdout);
  assert.deepEqual(triple(flex.printed), [200, 30, 5]);
  flex.url = "https://leek.example/";
  flex.bends = [{ temp_c: 180, minutes: 40, rest_max_min: 20 }];
  writeFileSync(flexFile, JSON.stringify(flex));
  assert.equal(cli("check", flexFile).status, 0);
  assert.equal(JSON.parse(cli("ask", flexFile, "180", "20").stdout).answer, "yes");
  const out = path.join(temp, "made");
  const zipFile = path.join(temp, "made.zip");
  const made = cli("make", page, flexFile, "--origin", "https://leek.example", "--out", out, "--zip", zipFile);
  assert.equal(made.status, 0, made.stderr);
  const check = spawnSync(process.execPath, [path.join(ROOT, "vendor/agentify-website/scripts/build_network.mjs"), path.join(out, "leek_street_kitchen.hocon"), "--manifest", path.join(out, "agent-manifest.json"), "--check"], { encoding: "utf8" });
  assert.equal(check.status, 0, check.stdout);
  assert.doesNotMatch(check.stdout, /WARNING/);
  assert.equal(cli("make", page, flexFile, "--origin", "https://leek.example", "--out", out).status, 1);
  assert.equal(cli("make", page).status, 1);
  assert.ok(!existsSync(path.join(out, "flex.json")));
  const open = path.join(temp, "made-open");
  assert.equal(cli("make", page, flexFile, "--origin", "https://leek.example", "--publish-table", "--out", open).status, 0);
  assert.ok(existsSync(path.join(open, "flex.json")));

  // The kit folder on its own has no runtime. It says so, writes nothing, and takes --runtime.
  const alone = path.join(temp, "alone/kit");
  cpSync(path.join(ROOT, "kit"), alone, { recursive: true });
  const moved = (...args) => spawnSync(process.execPath, [path.join(alone, "cli.mjs"), "make", page, flexFile, "--origin", "https://leek.example", "--out", path.join(temp, "alone/site"), ...args], { encoding: "utf8" });
  const lost = moved();
  assert.equal(lost.status, 1);
  assert.match(lost.stderr, /^I could not find the official Agentic Web runtime in .*--runtime DIR\.\n$/);
  assert.ok(!existsSync(path.join(temp, "alone/site")));
  const found = moved("--runtime", path.join(ROOT, "vendor/agentify-website/runtime"));
  assert.equal(found.status, 0, found.stderr);
  assert.ok(existsSync(path.join(temp, "alone/site/runtime/index.js")));
});
