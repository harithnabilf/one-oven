// Build one static folder per origin into dist/.
//
//   node scripts/build.mjs                     local origins (127.0.0.1:8080, localhost:8081-8085)
//   node scripts/build.mjs --live mysubdomain  https://<worker>.mysubdomain.workers.dev, into dist-live/
//   node scripts/build.mjs --base-port 9100    local origins on other ports
//   node scripts/build.mjs --out /some/dir     another output folder (default: dist, or dist-live with --live)
//
// The four agent blogs are written by kit/site.mjs, the same function the publish page
// runs in the browser. The official build_network.mjs then checks every file byte for byte.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VENDOR = path.join(ROOT, "vendor/agentify-website");
const TEXT = new Set([".html", ".js", ".mjs", ".json", ".css", ".svg", ".txt", ".md", ".hocon", ""]);

/** Return "ORIGIN_ALLIUM_HOUSE" for "allium-house". */
export function tokenName(id) {
  return `ORIGIN_${id.toUpperCase().replaceAll("-", "_")}`;
}

/** Read sites.config.json. */
async function readConfig() {
  return JSON.parse(await readFile(path.join(ROOT, "sites.config.json"), "utf8"));
}

/** Read the address of the source code, for {{REPO_URL}}. An empty one means there is no link yet. */
async function readRepo() {
  const { repo = "" } = await readConfig();
  if (repo !== "" && !/^https:\/\/[\w./~-]+$/.test(repo)) {
    throw new Error('"repo" in sites.config.json must be empty or a plain https address, such as https://github.com/name/project.');
  }
  return repo;
}

/** Read sites.config.json and work out each site's origin for this build. */
export async function readSites({ live = null, basePort = null } = {}) {
  if (live !== null && !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(live)) {
    throw new Error("--live needs your workers.dev subdomain, such as my-name.");
  }
  const config = await readConfig();
  return [config.oven, ...config.blogs].map((site, index) => {
    const port = basePort === null ? site.port : basePort + index;
    const origin = live ? `https://${site.worker}.${live}.workers.dev` : `http://${site.host}:${port}`;
    return { ...site, port, origin };
  });
}

/** Replace {{ORIGIN_*}} and {{REPO_URL}} in a text. */
export function fillTokens(text, sites, repo) {
  let out = text.replaceAll("{{REPO_URL}}", repo);
  for (const site of sites) {
    out = out.replaceAll(`{{${tokenName(site.id)}}}`, site.origin);
  }
  return out;
}

/** List every file under a folder, as paths relative to it with "/" separators. */
async function listFiles(folder) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
    .sort();
}

/** Fill the tokens in every text file under a folder, leaving the runtime alone. */
async function fillFolder(folder, sites, repo, log) {
  for (const file of await listFiles(folder)) {
    if (file.startsWith("runtime/") || !TEXT.has(path.extname(file))) continue;
    const full = path.join(folder, file);
    const text = await readFile(full, "utf8");
    const filled = fillTokens(text, sites, repo);
    if (filled !== text) await writeFile(full, filled);
    const left = filled.match(/\{\{ORIGIN_[A-Z_]+\}\}/);
    if (left) log.warn(`${file} uses ${left[0]}, which is not a site in sites.config.json.`);
  }
}

/** Write a Map of path -> text into a folder. */
async function writeFiles(folder, files) {
  for (const [name, body] of files) {
    const full = path.join(folder, name);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, body);
  }
}

/** Run the official network builder on one site folder and return its report. */
function runNetworkBuilder(folder, network, check) {
  const args = [
    path.join(VENDOR, "scripts/build_network.mjs"),
    path.join(folder, `${network}.hocon`),
    "--manifest", path.join(folder, "agent-manifest.json"),
  ];
  if (check) args.push("--check");
  const run = spawnSync(process.execPath, args, { encoding: "utf8" });
  return { ok: run.status === 0, text: `${run.stdout}${run.stderr}`.trim() };
}

/** The headers file for the oven: open agent files, and a closed policy for the tool worker. */
async function ovenHeaders(folder, network) {
  const manifest = JSON.parse(await readFile(path.join(folder, "agent-manifest.json"), "utf8").catch(() => "{}"));
  const protocol = String(manifest.linking?.protocol ?? "nsdeploy-link/v1").split("-link/")[0];
  const open = ["/agent-manifest.json", `/${network}.network.json`, "/links.json", "/agent-mcp.json", `/.well-known/${protocol}.json`, `/.well-known/${protocol}-agent.json`];
  // The page may load scripts from its own site only. The bridge stays open to framing.
  const policy = "  Content-Security-Policy: script-src 'self' blob:; object-src 'none'; base-uri 'none'";
  const lines = ["/", policy, "/index.html", policy, ...open.flatMap((file) => [file, "  Access-Control-Allow-Origin: *"])];
  lines.push(`/${network}.hocon`, "  Access-Control-Allow-Origin: *", "  Content-Type: text/plain; charset=utf-8");
  lines.push("/runtime/sandbox-worker.js", "  Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'");
  return `${lines.join("\n")}\n`;
}

/** The Wrangler config that deploys one folder as a static Worker. */
function wranglerConfig(site) {
  return `// Deploy with: npx wrangler deploy -c dist/${site.id}.wrangler.jsonc\n${JSON.stringify({
    name: site.worker,
    compatibility_date: "2026-12-01",
    workers_dev: true,
    assets: { directory: `./${site.id}` },
  }, null, 2)}\n`;
}

/** Copy the official runtime into a site folder. */
async function copyRuntime(folder) {
  await cp(path.join(VENDOR, "runtime"), path.join(folder, "runtime"), { recursive: true });
}

/** Build one recipe blog. Returns its partners.json entry, or null when sources are missing. */
async function buildBlog(site, sites, repo, dist, log) {
  const source = path.join(ROOT, "blogs", site.id);
  const folder = path.join(dist, site.id);
  const pageFile = path.join(source, "recipe.html");
  if (!existsSync(pageFile)) {
    log.warn(`blogs/${site.id}/recipe.html is missing, so this site was skipped.`);
    return null;
  }
  const { fromJsonLd, makeSite } = await import(pathToFileURL(path.join(ROOT, "kit/site.mjs")));
  const page = fillTokens(await readFile(pageFile, "utf8"), sites, repo);
  const theme = JSON.parse(await readFile(path.join(source, "theme.json"), "utf8"));
  const recipe = fromJsonLd(page);
  await mkdir(folder, { recursive: true });
  const entry = {
    id: site.id,
    site: site.site,
    dish: theme.dish,
    name: recipe.name,
    page: `${site.origin}/`,
    network_url: site.agent ? `${site.origin}/${site.network}` : null,
    printed: recipe.printed,
    swatch: theme.swatch,
  };
  if (!site.agent) {
    // An ordinary recipe page. Nothing is added to it.
    await writeFiles(folder, new Map([["index.html", page]]));
    return entry;
  }
  const flex = JSON.parse(fillTokens(await readFile(path.join(source, "flex.json"), "utf8"), sites, repo));
  // No publishTable, so the sample sites answer questions and do not publish flex.json.
  const files = makeSite({ recipe, flex, network: site.network, brand: site.site, origin: site.origin, theme, page });
  await writeFiles(folder, files);
  await copyRuntime(folder);
  await mkdir(path.join(folder, "kit"), { recursive: true });
  if (existsSync(path.join(ROOT, "kit/flex.mjs"))) {
    await cp(path.join(ROOT, "kit/flex.mjs"), path.join(folder, "kit/flex.mjs"));
  } else {
    log.warn("kit/flex.mjs is missing.");
  }
  const report = runNetworkBuilder(folder, site.network, true);
  log.network(site, report);
  return entry;
}

/** Build the oven page from sites/oven. */
async function buildOven(site, sites, partners, repo, dist, log) {
  const folder = path.join(dist, site.id);
  await cp(path.join(ROOT, "sites/oven"), folder, { recursive: true });
  await copyRuntime(folder);
  await mkdir(path.join(folder, "kit"), { recursive: true });
  for (const file of await readdir(path.join(ROOT, "kit"))) {
    if (file.endsWith(".mjs") && file !== "cli.mjs") {
      await cp(path.join(ROOT, "kit", file), path.join(folder, "kit", file));
    }
  }
  await writeFile(path.join(folder, "partners.json"), `${JSON.stringify(partners, null, 2)}\n`);
  await writeFile(path.join(folder, "runtime-files.json"), `${JSON.stringify(await listFiles(path.join(folder, "runtime")), null, 2)}\n`);
  if (!existsSync(path.join(folder, "_headers"))) {
    await writeFile(path.join(folder, "_headers"), await ovenHeaders(folder, site.network));
  }
  await fillFolder(folder, sites, repo, log);
  if (existsSync(path.join(folder, `${site.network}.hocon`)) && existsSync(path.join(folder, "agent-manifest.json"))) {
    log.network(site, runNetworkBuilder(folder, site.network, false));
  } else {
    log.warn(`sites/oven/${site.network}.hocon or agent-manifest.json is missing, so the oven has no network yet.`);
  }
}

/**
 * Build every site.
 *
 * Options: live (workers.dev subdomain), basePort, out (folder), quiet.
 * Returns {ok, dist, sites, partners, warnings, errors}.
 */
export async function build({ live = null, basePort = null, out = path.join(ROOT, live ? "dist-live" : "dist"), quiet = false } = {}) {
  const dist = path.resolve(out);
  const warnings = [];
  const errors = [];
  const say = (line) => { if (!quiet) console.log(line); };
  const log = {
    warn(text) { warnings.push(text); say(`WARNING: ${text}`); },
    network(site, report) {
      const found = report.text.split("\n").filter((line) => line.startsWith("WARNING"));
      for (const line of found) { warnings.push(`${site.id}: ${line}`); say(`${site.id}: ${line}`); }
      if (report.ok) {
        say(`${site.id}: network ${site.network} passes build_network.mjs`);
      } else {
        errors.push(`${site.id}: ${report.text}`);
        say(`${site.id}: network FAILED\n${report.text}`);
      }
    },
  };
  const sites = await readSites({ live, basePort });
  const repo = await readRepo();
  // Remove only what this script writes, so a wrong --out cannot empty another folder.
  await mkdir(dist, { recursive: true });
  for (const site of sites) {
    await rm(path.join(dist, site.id), { recursive: true, force: true });
  }
  const partners = [];
  for (const site of sites.slice(1)) {
    const entry = await buildBlog(site, sites, repo, dist, log);
    if (entry) partners.push(entry);
  }
  await buildOven(sites[0], sites, partners, repo, dist, log);
  // Only a live build can be deployed, so a local build leaves no deploy config behind.
  for (const site of sites) {
    const config = path.join(dist, `${site.id}.wrangler.jsonc`);
    if (live) await writeFile(config, wranglerConfig(site));
    else await rm(config, { force: true });
  }
  await writeFile(path.join(dist, "sites.json"), `${JSON.stringify(sites, null, 2)}\n`);
  say(`Built ${sites.length} sites in ${dist}${errors.length ? ` with ${errors.length} error(s)` : ""}.`);
  return { ok: errors.length === 0, dist, sites, partners, warnings, errors };
}

/** Read the command line. */
function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 2) {
    const value = argv[i + 1];
    if (value === undefined) throw new Error(`${argv[i]} needs a value.`);
    if (argv[i] === "--live") options.live = value;
    else if (argv[i] === "--out") options.out = value;
    else if (argv[i] === "--base-port") {
      options.basePort = Number(value);
      if (!Number.isInteger(options.basePort) || options.basePort < 1024 || options.basePort > 65500) {
        throw new Error("--base-port needs a port number from 1024 to 65500.");
      }
    } else throw new Error(`Unknown option ${argv[i]}.`);
  }
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await build(parseArgs(process.argv.slice(2)));
    process.exitCode = result.ok ? 0 : 1;
  } catch (error) {
    console.error(`Build failed: ${error.message}`);
    process.exitCode = 2;
  }
}
