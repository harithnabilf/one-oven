// Serve every built site on its own local origin, with the headers each folder's
// _headers file asks for, so a local run behaves like the hosted one.
//
//   node scripts/serve.mjs [--dist DIR]
//
// Stop it with Ctrl+C.

import { readFile, realpath, stat } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".hocon": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

/** Parse a Cloudflare/Netlify _headers file into [{path, headers}]. */
export function parseHeaders(text) {
  const rules = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (/^\s/.test(line)) {
      const at = line.indexOf(":");
      if (rules.length && at > 0) rules.at(-1).headers.push([line.slice(0, at).trim(), line.slice(at + 1).trim()]);
    } else {
      rules.push({ path: line.trim(), headers: [] });
    }
  }
  return rules;
}

/** Return the headers that apply to one URL path. A rule may end in "*". */
export function headersFor(rules, urlPath) {
  const headers = {};
  for (const rule of rules) {
    const hit = rule.path.endsWith("*") ? urlPath.startsWith(rule.path.slice(0, -1)) : urlPath === rule.path;
    if (hit) for (const [name, value] of rule.headers) headers[name] = value;
  }
  return headers;
}

/** Make a request handler for one site folder. */
export function handler(folder) {
  return async (request, response) => {
    const reply = (status, headers, body) => {
      response.writeHead(status, { "Cache-Control": "no-store", ...headers });
      response.end(request.method === "HEAD" ? undefined : body);
    };
    try {
      if (request.method !== "GET" && request.method !== "HEAD") {
        reply(405, { Allow: "GET, HEAD" }, "Method not allowed");
        return;
      }
      const urlPath = decodeURIComponent(new URL(request.url, "http://local").pathname);
      const root = await realpath(folder);
      let file = path.join(root, urlPath);
      if (urlPath.includes("\0") || (file !== root && !file.startsWith(root + path.sep))) {
        reply(403, {}, "Forbidden");
        return;
      }
      if (urlPath.endsWith("/")) file = path.join(file, "index.html");
      const info = await stat(file).catch(() => null);
      if (!info || !info.isFile() || urlPath === "/_headers") {
        reply(404, { "Content-Type": "text/plain; charset=utf-8" }, "Not found");
        return;
      }
      // Read _headers each time, so a rebuild needs no restart.
      const rules = parseHeaders(await readFile(path.join(root, "_headers"), "utf8").catch(() => ""));
      const type = TYPES[path.extname(file).toLowerCase()] || "application/octet-stream";
      reply(200, { "Content-Type": type, ...headersFor(rules, urlPath) }, await readFile(file));
    } catch (error) {
      reply(error instanceof URIError ? 400 : 500, {}, "Could not answer this request");
    }
  };
}

/** Listen on one address, or return null when this machine has no such address. */
function listen(folder, port, host) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler(folder));
    server.once("error", (error) => {
      if (error.code === "EADDRNOTAVAIL" || error.code === "EAFNOSUPPORT") resolve(null);
      else reject(error);
    });
    server.listen(port, host, () => resolve(server));
  });
}

/** Serve every site listed in <dist>/sites.json. Returns {servers, sites, close}. */
export async function serveAll(dist = path.join(ROOT, "dist")) {
  const sites = JSON.parse(await readFile(path.join(dist, "sites.json"), "utf8"));
  const servers = [];
  for (const site of sites) {
    // "localhost" can mean either loopback address, so listen on both.
    const hosts = site.host === "localhost" ? ["127.0.0.1", "::1"] : [site.host];
    for (const host of hosts) {
      const server = await listen(path.join(dist, site.id), site.port, host);
      if (server) servers.push(server);
    }
  }
  const close = () => Promise.all(servers.map((server) => new Promise((done) => {
    server.close(done);
    server.closeAllConnections();
  })));
  return { servers, sites, close };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf("--dist");
  try {
    const { sites } = await serveAll(at > 0 ? path.resolve(process.argv[at + 1]) : undefined);
    for (const site of sites.slice(1)) console.log(`${site.site.padEnd(16)} http://${site.host}:${site.port}/`);
    console.log(`\nOpen One Oven:   http://${sites[0].host}:${sites[0].port}/`);
  } catch (error) {
    if (error.code === "EADDRINUSE") {
      console.error(`Port ${error.port} is in use. Stop that server, or build with --base-port 9100 and serve again.`);
    } else if (error.code === "ENOENT") {
      console.error("Nothing is built yet. Run: node scripts/build.mjs");
    } else {
      console.error(error.message);
    }
    process.exit(1);
  }
}
