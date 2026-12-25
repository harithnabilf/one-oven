// Build the live sites and deploy all six to Cloudflare Workers.
//
//   npx wrangler login                     once, on your own computer
//   node scripts/deploy.mjs my-subdomain   https://one-oven.my-subdomain.workers.dev and five recipe sites
//   node scripts/deploy.mjs my-subdomain --dry-run   build and check, deploy nothing
//
// It creates or updates six workers on the account you are logged in to: one-oven and
// one-oven-<recipe site>. The recipe sites go first, so the oven never points at a site
// that is not there yet.

import { spawnSync } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { build } from "./build.mjs";

const WRANGLER = "wrangler@4.177.0";
const LOCAL = /https?:\/\/(localhost|127\.0\.0\.1):80\d\d/;

/** List our own published files that still name a local address. The runtime is not ours. */
async function localAddresses(dist) {
  const found = [];
  for (const entry of await readdir(dist, { recursive: true, withFileTypes: true })) {
    const file = path.join(entry.parentPath, entry.name);
    const name = path.relative(dist, file).split(path.sep).join("/");
    if (!entry.isFile() || name === "sites.json" || name.includes("/runtime/")) continue;
    if (/\.(json|html|hocon)$/.test(name) && LOCAL.test(await readFile(file, "utf8"))) found.push(name);
  }
  return found;
}

const [subdomain, flag] = process.argv.slice(2);
if (!subdomain || (flag && flag !== "--dry-run")) {
  console.error("Usage: node scripts/deploy.mjs <workers.dev subdomain> [--dry-run]");
  process.exit(2);
}
const result = await build({ live: subdomain });
const local = await localAddresses(result.dist);
if (!result.ok || local.length) {
  console.error(`Nothing was deployed. ${local.length ? `These files still name a local address: ${local.join(", ")}` : "The build has errors."}`);
  process.exit(1);
}
for (const site of [...result.sites.slice(1), result.sites[0]]) {
  const args = ["--yes", WRANGLER, "deploy", "-c", `${site.id}.wrangler.jsonc`];
  if (flag) args.push("--dry-run");
  console.log(`\n${flag ? "Checking" : "Deploying"} ${site.site} to ${site.origin}`);
  const run = spawnSync("npx", args, { cwd: result.dist, stdio: "inherit", shell: process.platform === "win32" });
  if (run.status !== 0) {
    console.error(`Stopped at ${site.site}. The sites before it are done. Fix the problem above and run this again.`);
    process.exit(1);
  }
}
console.log(`\n${flag ? "Dry run finished, nothing was deployed" : "Deployed"}: ${result.sites[0].origin}/`);
