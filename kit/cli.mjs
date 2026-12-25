#!/usr/bin/env node
// The recipe kit on the command line. Run it with no arguments for help.

import { existsSync } from "node:fs";
import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canItBend, validateFlex } from "./flex.mjs";
import { dishId, fromJsonLd, makeSite, networkName } from "./site.mjs";
import { zip } from "./zip.mjs";

const KIT = path.dirname(fileURLToPath(import.meta.url));
const VENDOR = path.join(KIT, "../vendor/agentify-website");

const HELP = `Recipe kit: give a recipe page its own agent.

  node kit/cli.mjs read page.html
      Read the recipe and print a draft flex.json. Add the settings you allow under "bends".

  node kit/cli.mjs check flex.json
      Check a flex.json file.

  node kit/cli.mjs ask flex.json 180 30
      Ask the recipe: 180 C, then a wait of 30 minutes?

  node kit/cli.mjs make page.html flex.json --origin https://recipes.example.com --out my-site
      Write the finished site. Other options:
        --zip my-site.zip     write a ZIP file as well, or instead of --out
        --brand "Site name"   default: the site name in the page or in flex.json
        --network name        default: made from the site name
        --theme theme.json    colours for the question form and the assistant
        --publish-table       also publish all your settings as flex.json and on the page
        --runtime DIR         the official browser runtime, if it is not in this project`;

/** Split the arguments into plain values and --options. */
function parse(argv) {
  const values = [];
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith("--")) values.push(argv[i]);
    else {
      const name = argv[i].slice(2);
      if (name === "publish-table") {
        options.publishTable = true;
        continue;
      }
      if (!["origin", "out", "zip", "brand", "network", "theme", "runtime"].includes(name)) throw new Error(`Unknown option --${name}.`);
      if (argv[i + 1] === undefined) throw new Error(`--${name} needs a value.`);
      options[name] = argv[i += 1];
    }
  }
  return { values, options };
}

/** Read a JSON file with a clear error. */
async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    throw new Error(`${file}: ${error.code === "ENOENT" ? "no such file" : "not valid JSON"}.`);
  }
}

/** Read flex.json and stop when it breaks the format. */
async function readFlex(file) {
  const flex = await readJson(file);
  const result = validateFlex(flex);
  if (!result.ok) throw new Error(`${file} has ${result.errors.length} problem(s):\n${result.errors.map((line) => `  - ${line}`).join("\n")}`);
  return flex;
}

/** Print a draft flex.json for a page. Notes go to stderr, so the draft can go to a file. */
async function read(file) {
  const recipe = fromJsonLd(await readFile(file, "utf8"));
  for (const warning of recipe.warnings) console.error(`Note: ${warning}`);
  if (!recipe.name) return 1;
  console.log(JSON.stringify({
    flex_version: 1,
    dish: dishId(recipe.name),
    name: recipe.name,
    site: recipe.site,
    url: "",
    printed: recipe.printed,
    bends: [],
  }, null, 2));
  return 0;
}

/** Find the official browser runtime, or say in plain words how to give it. */
function findRuntime(given) {
  const folder = path.resolve(given ?? path.join(VENDOR, "runtime"));
  if (existsSync(path.join(folder, "index.js"))) return folder;
  throw new Error(`I could not find the official Agentic Web runtime in ${folder}. A site needs it to run its agent. Copy the folder vendor/agentify-website/runtime from the One Oven project, then say where it is with --runtime DIR.`);
}

/** Write the site as a folder, a ZIP file or both. */
async function make([pageFile, flexFile], options) {
  if (!pageFile || !flexFile || !options.origin || !(options.out || options.zip)) {
    throw new Error("make needs a page, a flex.json, --origin, and --out or --zip.");
  }
  const runtime = findRuntime(options.runtime);
  const text = await readFile(pageFile, "utf8");
  const recipe = fromJsonLd(text);
  if (!recipe.name) throw new Error(recipe.warnings.join(" "));
  const flex = await readFlex(flexFile);
  const brand = options.brand ?? (flex.site || recipe.site);
  const network = options.network ?? networkName(brand);
  const files = makeSite({
    recipe, flex, network, brand,
    origin: options.origin,
    publishTable: options.publishTable === true,
    theme: options.theme ? await readJson(options.theme) : {},
    // A full page keeps its own look. A bare JSON-LD file gets a plain page.
    page: /<(?:html|body|main|article)\b/i.test(text) ? text : null,
  });
  files.set("kit/flex.mjs", await readFile(path.join(KIT, "flex.mjs"), "utf8"));
  if (options.zip) {
    const all = new Map(files);
    for (const entry of await readdir(runtime, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const full = path.join(entry.parentPath, entry.name);
      all.set(`runtime/${path.relative(runtime, full).split(path.sep).join("/")}`, new Uint8Array(await readFile(full)));
    }
    await writeFile(options.zip, zip(all));
    console.log(`Wrote ${options.zip} with ${all.size} files.`);
  }
  if (options.out) {
    // Never write over someone's folder.
    if ((await readdir(options.out).catch(() => [])).length) throw new Error(`${options.out} already has files in it. Pick a new folder.`);
    for (const [name, body] of files) {
      const full = path.join(options.out, name);
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, body);
    }
    await cp(runtime, path.join(options.out, "runtime"), { recursive: true });
    console.log(`Wrote ${options.out}.`);
    const checker = path.join(VENDOR, "scripts/build_network.mjs");
    if (existsSync(checker)) console.log(`Check it with the official tool:\n  node ${path.relative("", checker)} ${path.join(options.out, `${network}.hocon`)} --manifest ${path.join(options.out, "agent-manifest.json")} --check`);
  }
  console.log(`Network URL once it is online: ${new URL(options.origin).origin}/${network}`);
  return 0;
}

/** Run one command and return the exit code. */
export async function main(argv) {
  const { values, options } = parse(argv);
  const [command, ...rest] = values;
  if (command === "read" && rest[0]) return read(rest[0]);
  if (command === "check" && rest[0]) {
    const flex = await readFlex(rest[0]);
    console.log(`${rest[0]} is a valid Recipe Flex record with ${flex.bends.length} extra setting(s).`);
    return 0;
  }
  if (command === "ask" && rest.length === 3) {
    console.log(JSON.stringify(canItBend(await readFlex(rest[0]), { temp_c: Number(rest[1]), rest_min: Number(rest[2]) }), null, 2));
    return 0;
  }
  if (command === "make") return make(rest, options);
  console.log(HELP);
  return command ? 2 : 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
