// Run the official Open Agentic Web conformance check on every agent site here, and write
// what it really said to docs/conformance.md.
//
//   node scripts/conformance.mjs                    build, serve locally, check all agent sites
//   node scripts/conformance.mjs --only oven        check one site (writes nothing to docs/)
//   node scripts/conformance.mjs --live mysubdomain check the deployed sites over https
//   node scripts/conformance.mjs --base-port 9500   use other local ports
//
// The checker is conformance/check_site.mjs from cognizant-ai-labs/agentic-web at the
// commit in vendor/agentify-website/PINNED_COMMIT. AGENTIC_WEB_REPO names a clone to
// reuse; otherwise it is cloned into .cache/. CHROME_PATH names the Chrome to use.
// With CONFORMANCE_OTARI_API_KEY set, the check also sends its one real model request.
// Without it the run uses --scripted-only, and docs/conformance.md says so.

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, chown, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, readSites } from "./build.mjs";
import { serveAll } from "./serve.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VENDOR = path.join(ROOT, "vendor/agentify-website");
const REPO_URL = "https://github.com/cognizant-ai-labs/agentic-web";
const CHROMES = ["/opt/pw-browsers/chromium", "/usr/bin/google-chrome", "/usr/bin/chromium"];
const NOBODY = 65534;
const RANK = ["fail", "review", "warn", "info", "pass"];

/** Run a command and return its output. Throws with the output when it fails. */
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", ...options });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed: ${(result.stderr || result.error?.message || "").trim()}`);
  }
  return result.stdout.trim();
}

/** Find or clone the official repository, and check that it is at the pinned commit. */
async function officialRepo(pinned) {
  const given = process.env.AGENTIC_WEB_REPO;
  const folder = given ? path.resolve(given) : path.join(ROOT, ".cache/agentic-web");
  if (!existsSync(path.join(folder, "conformance/check_site.mjs"))) {
    if (given) throw new Error(`AGENTIC_WEB_REPO has no conformance/check_site.mjs: ${folder}`);
    await mkdir(path.dirname(folder), { recursive: true });
    await rm(folder, { recursive: true, force: true });
    console.log(`Cloning ${REPO_URL}`);
    // Keep the line endings as published, also on Windows, or the comparison below finds false differences.
    run("git", ["clone", "--quiet", "--config", "core.autocrlf=false", REPO_URL, folder]);
  }
  if (!given) run("git", ["-C", folder, "checkout", "--quiet", "--detach", pinned]);
  const head = run("git", ["-c", `safe.directory=${folder}`, "-C", folder, "rev-parse", "HEAD"]);
  if (head !== pinned) throw new Error(`The official repository is at ${head}, but this project is pinned to ${pinned}.`);
  return folder;
}

/** Compare our copy of the official runtime, scripts and templates with the repository's. */
async function compareVendor(repo) {
  const changed = [];
  let count = 0;
  for (const part of ["runtime", "scripts", "templates"]) {
    for (const entry of await readdir(path.join(VENDOR, part), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const file = path.relative(VENDOR, path.join(entry.parentPath, entry.name));
      const ours = await readFile(path.join(VENDOR, file));
      const theirs = await readFile(path.join(repo, "skills/agentify-website", file)).catch(() => null);
      count += 1;
      if (!theirs || !ours.equals(theirs)) changed.push(file);
    }
  }
  return { count, changed };
}

/**
 * Say how to start the checker.
 *
 * Chrome will not start as root with its sandbox on, and the check never turns the
 * sandbox off. So a root shell, such as a container's, runs the check as "nobody", from a
 * copy it can read, with a home folder of its own.
 */
async function launcher(repo, scratch) {
  if (process.getuid?.() !== 0) {
    return { repo, wrap: (args) => [process.execPath, args], env: process.env, user: "the current user" };
  }
  const copy = path.join(scratch, "official");
  await cp(path.join(repo, "conformance"), path.join(copy, "conformance"), { recursive: true });
  await cp(path.join(repo, "skills"), path.join(copy, "skills"), { recursive: true });
  const home = path.join(scratch, "home");
  await mkdir(home);
  await chown(home, NOBODY, NOBODY);
  const env = { ...process.env, HOME: home, TMPDIR: home };
  const wrap = (args) => ["setpriv", ["--reuid", String(NOBODY), "--regid", String(NOBODY), "--clear-groups", process.execPath, ...args]];
  return { repo: copy, wrap, env, user: "nobody, since Chrome's sandbox refuses root" };
}

/** Run the official check on one URL and return its JSON report. */
function check(url, { start, chrome, local }) {
  const args = [path.join(start.repo, "conformance/check_site.mjs"), url, "--json"];
  if (local) args.push("--local-site");
  if (!process.env.CONFORMANCE_OTARI_API_KEY) args.push("--scripted-only");
  if (chrome) args.push("--chrome", chrome);
  const [command, rest] = start.wrap(args);
  return new Promise((resolve) => {
    const child = spawn(command, rest, { env: start.env, cwd: start.repo, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (data) => { out += data; });
    child.stderr.on("data", (data) => { err += data; });
    child.on("error", (error) => resolve({ exit: null, error: error.message }));
    child.on("close", (exit) => {
      try {
        resolve({ exit, report: JSON.parse(out) });
      } catch {
        resolve({ exit, error: `${out}\n${err}`.trim().slice(-2000) || "The check printed nothing." });
      }
    });
  });
}

/** Make a text safe inside one Markdown table cell. */
const cell = (text) => String(text ?? "").replace(/\s+/g, " ").replaceAll("|", "\\|").replaceAll("<", "&lt;").trim();

/** Count a report's checks by status, such as "20 pass, 1 info". */
function tally(report) {
  const counts = new Map();
  for (const item of report.checks) counts.set(item.status, (counts.get(item.status) || 0) + 1);
  return RANK.filter((status) => counts.has(status)).map((status) => `${counts.get(status)} ${status}`).join(", ");
}

/** Write the results as Markdown. Every status and message is the checker's own. */
function markdown({ results, pinned, vendor, live, user }) {
  const first = results.find((result) => result.report)?.report;
  const lines = [
    "# Official conformance check",
    "",
    `Written by \`node scripts/conformance.mjs${live ? ` --live ${live}` : ""}\`. Every status and message below is the output of the official checker, not ours.`,
    "",
    `- Checker: [conformance/check_site.mjs](${REPO_URL}/tree/${pinned}/conformance), version ${first?.check_version ?? "unknown"}, at commit \`${pinned}\`.`,
    `- Run: ${first?.checked_at ?? new Date().toISOString()}, Chrome \`${first?.page?.chrome ?? "not started"}\`, Node ${process.version}, as ${user}.`,
    `- Sites: ${live ? "the deployed sites, over https" : "built by `scripts/build.mjs` and served on this computer, one origin each. This run does not test https hosting. After deploying, run it again with `--live`"}.`,
    process.env.CONFORMANCE_OTARI_API_KEY
      ? "- Model: the checker plays the model from a script, then sends one real request to Otari. See P2 for what came back."
      : "- Model: the checker plays the model from a script (`--scripted-only`). **No real model was called**, because no key was set. Set `CONFORMANCE_OTARI_API_KEY` and run it again to add that one request.",
    `- Official files in \`vendor/agentify-website\`: ${vendor.count} compared with the pinned commit, ${vendor.changed.length ? `**${vendor.changed.length} differ**: ${vendor.changed.join(", ")}` : "all identical"}.`,
    "",
    "The Card Box is not in this list. It is an ordinary recipe page with no agent, on purpose.",
    "",
    "| Site | Address checked | Result | Checks |",
    "| --- | --- | --- | --- |",
  ];
  for (const { site, url, report, error } of results) {
    lines.push(`| ${cell(site.site)} | ${url} | ${report ? `**${report.result}**` : "**did not finish**"} | ${report ? tally(report) : cell(error).slice(0, 200)} |`);
  }
  for (const { site, report, error } of results) {
    lines.push("", `## ${site.site}`, "");
    if (!report) {
      lines.push("The check did not finish. Its last output:", "", "```text", error, "```");
      continue;
    }
    lines.push(`${report.summary}`, "", "| Status | Check | Spec | What the checker said |", "| --- | --- | --- | --- |");
    for (const item of report.checks) {
      const said = item.findings.map((finding) => (finding.status === item.status ? finding.message : `${finding.status.toUpperCase()}: ${finding.message}`));
      lines.push(`| ${item.status.toUpperCase()} | ${cell(`${item.code} ${item.id}: ${item.title}`)} | ${cell(item.spec)} | ${cell(said.join(" "))} |`);
    }
    if (report.page?.not_run || report.page?.error) {
      lines.push("", `Page check: ${cell(report.page.error || report.page.not_run)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

/** Read the command line. */
function parseArgs(argv) {
  const options = { live: null, only: null, basePort: 9500 };
  for (let i = 0; i < argv.length; i += 2) {
    const value = argv[i + 1];
    if (value === undefined) throw new Error(`${argv[i]} needs a value.`);
    if (argv[i] === "--live") options.live = value;
    else if (argv[i] === "--only") options.only = value;
    else if (argv[i] === "--base-port") options.basePort = Number(value);
    else throw new Error(`Unknown option ${argv[i]}.`);
  }
  return options;
}

/** Build, serve, check each agent site in turn, and write the document. */
async function main() {
  const options = parseArgs(process.argv.slice(2));
  const pinned = (await readFile(path.join(VENDOR, "PINNED_COMMIT"), "utf8")).match(/[0-9a-f]{40}/)[0];
  const repo = await officialRepo(pinned);
  const vendor = await compareVendor(repo);
  // The build goes to a folder of its own, so a dev server on dist/ is left alone.
  const scratch = await mkdtemp(path.join(os.tmpdir(), "one-oven-conformance-"));
  let served = null;
  try {
    await chmod(scratch, 0o755);
    let sites;
    if (options.live) {
      sites = await readSites({ live: options.live });
    } else {
      const built = await build({ basePort: options.basePort, out: path.join(scratch, "dist"), quiet: true });
      if (!built.ok) throw new Error(`The build failed:\n${built.errors.join("\n")}`);
      sites = built.sites;
      served = await serveAll(built.dist);
    }
    const agentSites = sites.filter((site) => site.network && (!options.only || site.id === options.only));
    if (!agentSites.length) throw new Error(`No agent site is called "${options.only}".`);
    const chrome = process.env.CHROME_PATH || process.env.CHROME || CHROMES.find((file) => existsSync(file)) || null;
    const start = await launcher(repo, scratch);
    // Two at a time: each check runs its own Chrome and takes a few minutes.
    const queue = agentSites.map((site, index) => ({ site, index, url: `${site.origin}/` }));
    const results = [];
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        console.log(`Checking ${job.site.site} at ${job.url}`);
        const outcome = await check(job.url, { start, chrome, local: !options.live });
        results[job.index] = { ...job, ...outcome };
        console.log(`${job.site.site}: ${outcome.report ? `${outcome.report.summary} (${tally(outcome.report)})` : `did not finish: ${outcome.error}`}`);
      }
    };
    await Promise.all(options.live ? [worker()] : [worker(), worker()]);
    if (!options.only) {
      await mkdir(path.join(ROOT, "docs"), { recursive: true });
      await writeFile(path.join(ROOT, "docs/conformance.md"), markdown({ results, pinned, vendor, live: options.live, user: start.user }));
      console.log("Wrote docs/conformance.md");
    } else {
      console.log(markdown({ results, pinned, vendor, live: options.live, user: start.user }));
    }
    return results.every((result) => result.report?.result === "PASS") ? 0 : 1;
  } finally {
    await served?.close();
    await rm(scratch, { recursive: true, force: true });
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(`Conformance run stopped: ${error.message}`);
  process.exitCode = 2;
}
