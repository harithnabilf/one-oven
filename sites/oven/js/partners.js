// Partners: the only code of the board that talks to a recipe site.
// Nothing is sent to an origin until the visitor allows it, and every contact is written
// down in `leftPage`, also the ones the assistant makes (site.js reports those here).
// A recipe site is a stranger. The read functions below keep only the fields we know, in
// the types and ranges the format allows, and none of its own text goes further than
// `says`, `note` and two short names. Its error texts are never shown or passed on.
import { LIMITS, isOption } from "../kit/flex.mjs";

const ACTION = "can_it_bend";
const ANSWERS = new Set(["yes", "counter", "no"]);
const SAMPLE_QUESTION = { temp_c: 180, rest_min: 40 };
const MANIFEST_MAX = 256 * 1024; // bytes. A real one is under 3 KB.
const SAYS_MAX = 240;

const plain = value => typeof value === "object" && value !== null && !Array.isArray(value);
const messageOf = (name, args) => `${name} ${JSON.stringify(args)}`;
const optionOf = ({ temp_c, minutes, rest_max_min }) => ({ temp_c, minutes, rest_max_min });

/** Text from another site: one line, no hidden or direction-changing characters, no markup, cut at `max`. */
export function tidy(value, max) {
  if (typeof value !== "string") return "";
  const text = value.slice(0, max * 8).replace(/\s+/g, " ").replace(/[\p{C}\p{Default_Ignorable_Code_Point}\u2800<>`]/gu, "")
    .replace(/(\p{M}{2})\p{M}+/gu, "$1").replace(/ +/g, " ").trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const word = cut.lastIndexOf(" ");
  return `${(word > max / 2 ? cut.slice(0, word) : cut).replace(/[\uD800-\uDBFF]$/, "")}…`;
}

/** A name from another site: letters, digits and a little punctuation. */
const nameText = (value, max) => tidy(value, max).replace(/[^\p{L}\p{M}\p{N} &'’(),.+!…/-]/gu, "").trim();

/** An http(s) address. Plain http only works on this computer. Throws in plain words. */
function readUrl(text) {
  const typed = String(text ?? "").trim().slice(0, 2000);
  let url;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`); } catch { throw new Error("That is not a web address."); }
  if (!typed || !["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Use an https web address.");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol === "http:" && !local) throw new Error("Use an https address. Plain http only works for a site on this computer.");
  return url;
}

/** "https://site/path/network" -> {base, origin, network}. Throws on anything else. */
export function readNetworkUrl(text) {
  const url = readUrl(text);
  const parts = url.pathname.split("/").filter(Boolean);
  const network = parts.pop();
  if (!network || !/^[\w-]{1,80}$/.test(network)) throw new Error("Use the full agent address, such as https://site.example/my_kitchen.");
  return { base: [url.origin, ...parts].join("/"), origin: url.origin, network };
}

/**
 * What a visitor pastes: a full agent address, or just a site or one of its pages.
 * "https://site/net" -> {base, origin, network}, "https://site/" -> {base, origin, network: null}.
 */
export function readSiteAddress(text) {
  const url = readUrl(text);
  const last = url.pathname.split("/").pop();
  if (last && /^[\w-]{1,80}$/.test(last)) return readNetworkUrl(url.href);
  return { base: new URL("./", url).href.replace(/\/$/, ""), origin: url.origin, network: null };
}

const originOf = partner => (partner.network_url ? readNetworkUrl(partner.network_url).origin : partner.address ? new URL(partner.address).origin : null);

/**
 * Keep only the fields we know, and only if they make sense. Throws otherwise.
 * "yes" must be a yes to this very question. "no" means as printed, whatever came with it.
 */
export function readAnswer(raw, partner, question) {
  if (!plain(raw) || !ANSWERS.has(raw.answer) || !isOption(raw.offer) || raw.dish !== (partner.their_dish || partner.dish)) throw new Error(`${partner.site} sent an answer this page could not read.`);
  if (raw.answer === "yes" && (raw.offer.temp_c !== question.temp_c || raw.offer.rest_max_min < question.rest_min)) throw new Error(`${partner.site} said yes to a different question.`);
  return {
    dish: partner.dish,
    asked: { temp_c: question.temp_c, rest_min: question.rest_min },
    answer: raw.answer,
    offer: optionOf(raw.answer === "no" ? partner.printed : raw.offer),
    says: tidy(raw.says, SAYS_MAX),
    note: raw.answer === "no" ? "" : tidy(raw.note, LIMITS.note),
    url: partner.page,
  };
}

/** Keep only a printed recipe we can place on the board. Throws otherwise. */
export function readRecipe(raw) {
  const name = nameText(raw?.name, LIMITS.name);
  if (!plain(raw) || !isOption(raw.printed) || !name || typeof raw.dish !== "string" || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(raw.dish)) {
    throw new Error("That site answered, but not with a recipe this page can read.");
  }
  if (raw.dish.length > LIMITS.dish) throw new Error(`That recipe's id is longer than ${LIMITS.dish} characters, so this page cannot use it.`);
  return { dish: raw.dish, name, site: nameText(raw.site, LIMITS.site), printed: optionOf(raw.printed) };
}

/** What a site answered, in a few words for the log. */
export const replyText = ({ answer, offer }) => `${answer}: ${offer.temp_c} °C for ${offer.minutes} min, waits up to ${offer.rest_max_min}`;

export class Partners extends EventTarget {
  /** @param {{askVisitor?: (list, about) => Promise<Iterable<string>>, timeout?: number}} options */
  constructor({ askVisitor = consentSheet, timeout = 8000 } = {}) {
    super();
    this.askVisitor = askVisitor;
    this.timeout = timeout;
    this.allowed = new Set();
    this.declined = new Set(); // origins the visitor was asked about and did not allow
    this.leftPage = [];
    this.clients = new Map(); // base -> the open action bridge
    this.manifests = new Map(); // base -> a manifest already read
    this.running = new Set(); // one AbortController per question on its way
  }

  isAllowed(partner) { const origin = originOf(partner); return Boolean(origin) && this.allowed.has(origin); }

  isDeclined(partner) { const origin = originOf(partner); return Boolean(origin) && this.declined.has(origin); }

  /**
   * Show one sheet for every site not yet allowed. Resolves with all allowed origins.
   * `purpose` picks its words: "plan" (questions to come), "question" (this one), "recipe"
   * (a site added by its agent address) or "find" (a site added by its plain address).
   */
  async consent(list, { purpose = "plan", question = SAMPLE_QUESTION, signal } = {}) {
    if (list.some(partner => originOf(partner) && !this.isAllowed(partner)) && !signal?.aborted) {
      const sends = purpose === "find" ? ["agent-manifest.json", "get_recipe {}"] : purpose === "recipe" ? ["get_recipe {}"] : [messageOf(ACTION, question)];
      const sheet = list.map(partner => ({ id: partner.id, site: partner.site, name: partner.name, page: partner.page, origin: originOf(partner), sends, allowed: this.isAllowed(partner) }));
      const already = [...new Set(this.leftPage.map(entry => entry.site))];
      const before = this.allowed;
      const chosen = new Set((await this.askVisitor(sheet, { purpose, question, already, signal })) || []);
      // Closed because the question was stopped or permissions were withdrawn: that is no answer.
      if (!signal?.aborted && before === this.allowed) {
        for (const { origin } of sheet) {
          if (!origin || this.allowed.has(origin)) continue;
          if (chosen.has(origin)) { this.allowed.add(origin); this.declined.delete(origin); } else this.declined.add(origin);
        }
      }
    }
    return new Set(this.allowed);
  }

  /** Forget every permission, stop every question on its way and close every bridge. */
  forget() {
    this.allowed = new Set();
    this.declined.clear();
    for (const stop of this.running) stop.abort(new Error("Permission was withdrawn, so nothing more was sent."));
    for (const base of [...this.clients.keys()]) this.#close(base);
    this.manifests.clear();
  }

  /**
   * Write down one contact. kind: "opened", "question" or "assistant". Returns the entry.
   * `back` is what came back, filled in by reply(). `at`, `to` and `sent` are older names.
   */
  note({ site, origin }, kind, text) {
    const time = new Date().toISOString();
    const entry = { time, site, origin, kind, text, back: null, at: time, to: origin, sent: text };
    this.leftPage.push(entry);
    this.dispatchEvent(new Event("note"));
    return entry;
  }

  /** Add what came back to a contact written down earlier. */
  reply(entry, back) {
    entry.back = back;
    this.dispatchEvent(new Event("note"));
  }

  /** Ask one recipe if it can bend. Rejects if not allowed, stopped, offline or unreadable. */
  async ask(partner, { temp_c, rest_min }, { signal } = {}) {
    const args = { temp_c, rest_min };
    return this.#run(partner, ACTION, args, signal, raw => {
      const answer = readAnswer(raw, partner, args);
      return [answer, replyText(answer)];
    });
  }

  /** Ask a site that was added by address for its recipe. */
  async recipe(partner) {
    return this.#run(partner, "get_recipe", {}, undefined, raw => {
      const recipe = readRecipe(raw);
      return [recipe, `recipe: ${recipe.name}`];
    });
  }

  /** Find the one network of a plain site address that shares can_it_bend. Resolves with its full address. */
  async find(partner) {
    return this.#limited(partner, undefined, async signal => {
      const top = new URL(partner.address).origin;
      for (const base of new Set([partner.address, top])) {
        this.#mayGoOn(partner, signal);
        const entry = this.note({ site: partner.site, origin: top }, "opened", `Read ${base === top ? "" : `${base.slice(top.length + 1)}/`}agent-manifest.json`);
        let manifest = null;
        try { manifest = await this.#manifest(partner, base, signal); } catch (error) {
          this.reply(entry, "no reply");
          if (signal.aborted || error.offline) throw error;
          continue;
        }
        const shares = one => Array.isArray(one?.agentTools) && one.agentTools.includes(ACTION);
        const names = (Array.isArray(manifest.networks) ? manifest.networks.slice(0, 50) : [])
          .filter(network => typeof network?.name === "string" && /^[\w-]{1,80}$/.test(network.name) && shares(network.actions || manifest.actions)).map(network => network.name);
        this.reply(entry, names.length ? `lists ${names.slice(0, 3).join(", ")}` : "no recipe agent");
        if (names.length > 1) throw new Error("This site has more than one recipe agent. Use the full address of one of them.");
        if (names.length === 1) return `${base}/${names[0]}`;
      }
      throw new Error("This site has no recipe agent yet.");
    });
  }

  /** Run `work` with one time limit. The timer, `outer` and forget() all stop it for good. */
  async #limited(partner, outer, work) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(new Error(`${partner.site} did not answer in time.`)), this.timeout);
    const halt = () => stop.abort(new Error("The question was stopped before an answer came."));
    outer?.addEventListener("abort", halt, { once: true });
    this.running.add(stop);
    const stopped = new Promise((_, reject) => stop.signal.addEventListener("abort", () => reject(stop.signal.reason), { once: true }));
    stopped.catch(() => {});
    if (outer?.aborted) halt();
    try {
      return await Promise.race([stopped, work(stop.signal)]);
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener("abort", halt);
      this.running.delete(stop);
      stop.abort(new Error("Finished.")); // whatever was started here ends here
    }
  }

  /** The last look before anything leaves: not stopped, and still allowed. */
  #mayGoOn(partner, signal) {
    signal.throwIfAborted();
    if (!this.isAllowed(partner)) throw new Error(`You have not allowed this page to contact ${partner.site}.`);
  }

  async #run(partner, name, args, outer, read) {
    if (!partner.network_url) throw new Error(`${partner.site} has no agent to ask.`);
    const where = readNetworkUrl(partner.network_url);
    try {
      return await this.#limited(partner, outer, async signal => {
        this.#mayGoOn(partner, signal);
        const client = await this.#open(partner, where, signal);
        this.#mayGoOn(partner, signal);
        const entry = this.note({ site: partner.site, origin: where.origin }, "question", messageOf(name, args));
        const lost = () => { if (entry.back === null) this.reply(entry, "no reply"); };
        signal.addEventListener("abort", lost, { once: true });
        let raw;
        try {
          raw = await client.request("execute", { name, args, requestId: crypto.randomUUID(), slyData: {} });
        } catch {
          // The site's own error text stops here: it could say anything.
          signal.throwIfAborted();
          this.reply(entry, "refused");
          throw new Error(`${partner.site} refused the question.`);
        }
        signal.throwIfAborted();
        try {
          const [value, back] = read(raw);
          this.reply(entry, back);
          return value;
        } catch (error) {
          this.reply(entry, "a reply this page could not use");
          throw error;
        }
      });
    } catch (error) {
      this.#close(where.base);
      throw error;
    }
  }

  /** Read a public agent-manifest.json: from this origin only, no cookies, no redirect, 256 KB at most. */
  async #manifest(partner, base, signal) {
    if (this.manifests.has(base)) return this.manifests.get(base);
    const offline = () => {
      signal.throwIfAborted();
      throw Object.assign(new Error(`${partner.site} could not be reached, or it sends visitors to another site.`), { offline: true });
    };
    // A redirect could lead to an origin the visitor never saw on the sheet, so it is an error.
    const response = await fetch(`${base}/agent-manifest.json`, { credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal }).catch(offline);
    if (!response.ok) throw new Error(`${partner.site} has no agent manifest.`);
    const parts = [];
    const reader = response.body.getReader();
    for (let size = 0; ;) {
      const { done, value } = await reader.read().catch(offline);
      if (done) break;
      size += value.length;
      if (size > MANIFEST_MAX) {
        reader.cancel().catch(() => {});
        throw new Error(`${partner.site} has an agent manifest that is too big to read.`);
      }
      parts.push(value);
    }
    let manifest = null;
    try { manifest = JSON.parse(await new Blob(parts).text()); } catch { /* refused below */ }
    if (!plain(manifest)) throw new Error(`${partner.site} has an agent manifest this page could not read.`);
    this.manifests.set(base, manifest);
    return manifest;
  }

  /** Open the site's action bridge once and keep it for the next question. */
  async #open(partner, { base, origin, network }, signal) {
    if (this.clients.has(base)) return this.clients.get(base);
    const { ActionBridgeClient, sameOriginAsset } = await import("../runtime/action-transport.js");
    this.#mayGoOn(partner, signal);
    const known = this.manifests.has(base);
    const entry = this.note({ site: partner.site, origin }, "opened", known ? "Opened the action bridge" : "Opened agent-manifest.json");
    let client;
    const close = () => client?.dispose();
    signal.addEventListener("abort", close, { once: true });
    try {
      const manifest = await this.#manifest(partner, base, signal);
      // The exact network that was named, never another one of the same site.
      if (!Array.isArray(manifest.networks) || !manifest.networks.some(one => one?.name === network)) throw new Error(`${partner.site} publishes no agent called ${network}.`);
      if (manifest.actions?.version !== 1 || typeof manifest.actions.bridge !== "string") throw new Error(`${partner.site} shares no actions.`);
      this.#mayGoOn(partner, signal);
      if (!known) entry.text = entry.sent = "Opened agent-manifest.json and the action bridge";
      client = new ActionBridgeClient(sameOriginAsset(base, manifest.actions.bridge), partner.site);
      await client.connect().catch(() => { throw new Error(`${partner.site} did not open its action bridge.`); });
      this.#mayGoOn(partner, signal);
      this.clients.set(base, client);
      return client;
    } catch (error) {
      close();
      this.reply(entry, "no reply");
      throw error;
    } finally {
      signal.removeEventListener("abort", close);
    }
  }

  #close(base) {
    this.clients.get(base)?.dispose();
    this.clients.delete(base);
  }
}

const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

/** What the sheet says. Plain data, so tests can check it. */
export function sheetWords(list, { purpose = "plan", question = SAMPLE_QUESTION, already = [] } = {}) {
  const waiting = list.filter(entry => entry.origin && !entry.allowed);
  const more = list.some(entry => entry.allowed);
  const one = waiting.length === 1;
  const lead = {
    plan: `${one ? "If you allow it, this site gets" : "Each site you allow gets"} short questions like this one, with different numbers:`,
    question: "If you allow it, this site gets this question:",
    recipe: "If you allow it, this page sends the site one request:",
    find: `If you allow it, this page reads the file agent-manifest.json on ${waiting[0]?.origin} to find its recipe agent, then sends one request:`,
  }[purpose];
  const wait = question.rest_min ? `wait ${purpose === "plan" ? "up to " : ""}${question.rest_min} minutes` : "go straight to the table";
  const means = purpose === "plan" || purpose === "question"
    ? `That means: can this dish cook at ${question.temp_c} °C and ${wait}? Your menu, dinner time and other dishes stay here.`
    : "That asks for the public recipe on that site. After that, the only other question is whether the dish can bend.";
  return {
    title: one ? `Ask ${waiting[0].site}?` : `Ask ${more ? "" : "these "}${waiting.length} ${more ? "more " : ""}recipe sites?`,
    lead: `${already.length ? `Nothing more is sent until you choose. Already asked: ${already.join(", ")}.` : "Nothing has been sent yet."} ${lead}`,
    sends: [...new Set(waiting.flatMap(entry => entry.sends))],
    small: `${means} ${one ? "This stays" : "A site you allow stays"} allowed until you press Start over or reload. As with any web request, a site you contact can see your IP address and this page’s address.`,
  };
}

/** The one permission sheet. Resolves with the origins the visitor allowed. */
export function consentSheet(list, about = {}) {
  return new Promise(resolve => {
    if (about.signal?.aborted) { resolve([]); return; }
    const words = sheetWords(list, about);
    const waiting = list.filter(entry => entry.origin && !entry.allowed);
    const single = waiting.length === 1;
    const boxes = [];
    const rows = list.map(entry => {
      const open = Boolean(entry.origin) && !entry.allowed;
      const box = make("input", { type: "checkbox", value: entry.origin || "", checked: entry.allowed, disabled: !open });
      if (open) boxes.push(box);
      return make("li", { className: open && !single ? "" : "sheet-none" }, make("label", {},
        box,
        make("span", { className: "sheet-site" }, make("b", { textContent: entry.site }), ` ${entry.name || ""}`),
        make("span", { className: "sheet-origin", textContent: entry.allowed ? `${entry.origin}, already allowed` : entry.origin || "No agent, so nobody to ask. Not contacted." }),
      ));
    });
    const all = make("button", { type: "button", className: "button button-main", textContent: single ? "Allow" : "Allow all" });
    const some = make("button", { type: "button", className: "button", textContent: "Allow ticked only", disabled: true });
    const none = make("button", { type: "button", className: "button button-quiet", textContent: "Not now" });
    // Start on the heading, which Enter cannot press, so a stray Enter allows nothing.
    const title = make("h2", { id: "sheet-title", textContent: words.title, tabIndex: -1, autofocus: true });
    const dialog = make("dialog", { className: "sheet", id: "consent-sheet" },
      title,
      make("p", { textContent: words.lead }),
      ...words.sends.map(text => make("code", { className: "sheet-code", textContent: text })),
      make("p", { className: "sheet-small", textContent: words.small }),
      make("ul", { className: "sheet-list" }, ...rows),
      make("div", { className: "sheet-buttons" }, all, ...(single ? [] : [some]), none),
    );
    dialog.setAttribute("aria-labelledby", "sheet-title");
    const nobody = () => finish([]);
    const finish = origins => { about.signal?.removeEventListener("abort", nobody); dialog.close(); dialog.remove(); resolve(origins); };
    dialog.addEventListener("change", () => { some.disabled = !boxes.some(box => box.checked); });
    all.addEventListener("click", () => finish(waiting.map(entry => entry.origin)));
    some.addEventListener("click", () => finish(boxes.filter(box => box.checked).map(box => box.value)));
    none.addEventListener("click", nobody);
    dialog.addEventListener("cancel", event => { event.preventDefault(); nobody(); });
    about.signal?.addEventListener("abort", nobody, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
}
