// Partners: the only code on this page that talks to a recipe site.
// Nothing is sent to an origin until the visitor allows it, and every message
// that leaves is written down in `leftPage`.

const ACTION = "can_it_bend";
const ANSWERS = new Set(["yes", "counter", "no"]);
const QUESTION_FORMAT = `${ACTION} {"temp_c": 180, "rest_min": 40}`;

const whole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const line = (value, max) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
const wait = (promise, ms, message) => {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
};

/** "https://site/path/network" -> {base, origin, network}. Throws on anything else. */
export function readNetworkUrl(text) {
  let url;
  try { url = new URL(String(text).trim()); } catch { throw new Error("That is not a web address."); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Use an http or https address.");
  const parts = url.pathname.split("/").filter(Boolean);
  const network = parts.pop();
  if (!network || !/^[\w-]{1,80}$/.test(network)) throw new Error("Use the full agent address, such as https://site.example/my_kitchen.");
  return { base: [url.origin, ...parts].join("/"), origin: url.origin, network };
}

/** Keep only the fields we know, and only if they make sense. Throws otherwise. */
export function readAnswer(raw, partner, question) {
  const offer = raw?.offer;
  const ok = raw && ANSWERS.has(raw.answer) && raw.dish === partner.dish
    && offer && whole(offer.temp_c, 60, 300) && whole(offer.minutes, 1, 1440) && whole(offer.rest_max_min, 0, 720);
  if (!ok) throw new Error(`${partner.site} sent an answer this page could not read.`);
  if (raw.answer === "yes" && offer.temp_c !== question.temp_c) throw new Error(`${partner.site} said yes to a different temperature.`);
  return {
    dish: partner.dish,
    asked: { temp_c: question.temp_c, rest_min: question.rest_min },
    answer: raw.answer,
    offer: { temp_c: offer.temp_c, minutes: offer.minutes, rest_max_min: offer.rest_max_min },
    says: line(raw.says, 240),
    url: partner.page,
  };
}

/** Keep only a printed recipe we can place on the board. Throws otherwise. */
export function readRecipe(raw, site) {
  const printed = raw?.printed;
  const dish = line(raw?.dish, 60);
  const name = line(raw?.name, 60);
  if (!/^[a-z0-9-]+$/.test(dish) || !name || !printed || !whole(printed.temp_c, 60, 300)
    || !whole(printed.minutes, 5, 480) || !whole(printed.rest_max_min, 0, 720)) {
    throw new Error("That site answered, but not with a recipe this page can read.");
  }
  return { dish, name, site: line(raw.site, 40) || site, printed: { temp_c: printed.temp_c, minutes: printed.minutes, rest_max_min: printed.rest_max_min } };
}

export class Partners {
  /** @param {{askVisitor?: (list) => Promise<Iterable<string>>, timeout?: number}} options */
  constructor({ askVisitor = consentSheet, timeout = 8000 } = {}) {
    this.askVisitor = askVisitor;
    this.timeout = timeout;
    this.allowed = new Set();
    this.leftPage = [];
    this.clients = new Map();
  }

  isAllowed(partner) { return Boolean(partner.network_url) && this.allowed.has(readNetworkUrl(partner.network_url).origin); }

  /** Show one sheet for every site not yet allowed. Resolves with all allowed origins. */
  async consent(list) {
    const waiting = list.some(partner => partner.network_url && !this.isAllowed(partner));
    if (waiting) {
      const sheet = list.map(partner => {
        const origin = partner.network_url ? readNetworkUrl(partner.network_url).origin : null;
        return { id: partner.id, site: partner.site, name: partner.name, page: partner.page, origin, sends: partner.sends || QUESTION_FORMAT, allowed: origin ? this.allowed.has(origin) : false };
      });
      const shown = new Set(sheet.map(entry => entry.origin).filter(Boolean));
      for (const origin of (await this.askVisitor(sheet)) || []) if (shown.has(origin)) this.allowed.add(origin);
    }
    return new Set(this.allowed);
  }

  /** Forget every permission and close every open bridge. */
  forget() {
    this.allowed.clear();
    for (const site of this.clients.values()) site.then(({ client }) => client.dispose(), () => {});
    this.clients.clear();
  }

  note(partner, sent) {
    this.leftPage.push({ at: new Date().toISOString(), site: partner.site, to: readNetworkUrl(partner.network_url).origin, sent });
  }

  /** Ask one recipe if it can bend. Rejects if not allowed, offline or unreadable. */
  async ask(partner, { temp_c, rest_min }) {
    const args = { temp_c, rest_min };
    const raw = await this.#run(partner, ACTION, args);
    return readAnswer(raw, partner, args);
  }

  /** Ask a site that was added by address for its recipe. */
  async recipe(partner) {
    return readRecipe(await this.#run(partner, "get_recipe", {}), partner.site);
  }

  async #run(partner, name, args) {
    if (!partner.network_url) throw new Error(`${partner.site} has no agent to ask.`);
    if (!this.isAllowed(partner)) throw new Error(`You have not allowed this page to contact ${partner.site}.`);
    const { base } = readNetworkUrl(partner.network_url);
    try {
      return await wait((async () => {
        const { client } = await this.#open(partner, base);
        this.note(partner, `${name} ${JSON.stringify(args)}`);
        return client.request("execute", { name, args, requestId: crypto.randomUUID(), slyData: {} });
      })(), this.timeout, `${partner.site} did not answer in time.`);
    } catch (error) {
      this.clients.get(base)?.then(({ client }) => client.dispose(), () => {});
      this.clients.delete(base);
      throw error;
    }
  }

  /** Open the site's action bridge once and keep it for the next question. */
  #open(partner, base) {
    if (!this.clients.has(base)) {
      this.clients.set(base, (async () => {
        const { ActionBridgeClient, sameOriginAsset } = await import("../runtime/action-transport.js");
        this.note(partner, "Opened agent-manifest.json and the action bridge");
        const response = await fetch(`${base}/agent-manifest.json`, { credentials: "omit" }).catch(() => { throw new Error(`${partner.site} could not be reached.`); });
        if (!response.ok) throw new Error(`${partner.site} has no agent manifest.`);
        const manifest = await response.json();
        if (manifest.actions?.version !== 1 || !manifest.actions.bridge) throw new Error(`${partner.site} shares no actions.`);
        const client = new ActionBridgeClient(sameOriginAsset(base, manifest.actions.bridge), partner.site);
        await client.connect();
        return { client };
      })());
    }
    return this.clients.get(base);
  }
}

const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

/** The one permission sheet. Resolves with the origins the visitor allowed. */
export function consentSheet(list) {
  return new Promise(resolve => {
    const askable = list.filter(entry => entry.origin);
    const single = askable.length === 1;
    const boxes = [];
    const rows = list.map(entry => {
      const box = make("input", { type: "checkbox", value: entry.origin || "", checked: entry.allowed, disabled: !entry.origin || entry.allowed });
      if (entry.origin) boxes.push(box);
      return make("li", { className: entry.origin && !single ? "" : "sheet-none" }, make("label", {},
        box,
        make("span", { className: "sheet-site" }, make("b", { textContent: entry.site }), ` ${entry.name || ""}`),
        make("span", { className: "sheet-origin", textContent: entry.origin || "No agent, so nobody to ask. Not contacted." }),
      ));
    });
    const sends = [...new Set(askable.map(entry => entry.sends))];
    const adding = !sends.includes(QUESTION_FORMAT); // a site added by address is first asked for its recipe
    const all = make("button", { type: "button", className: "button button-main", textContent: single ? "Allow" : "Allow all", autofocus: true });
    const some = make("button", { type: "button", className: "button", textContent: "Allow ticked only", disabled: true });
    const none = make("button", { type: "button", className: "button button-quiet", textContent: "Not now" });
    const title = make("h2", { id: "sheet-title", textContent: single ? `Ask ${askable[0].site}?` : `Ask these ${askable.length} recipe sites?` });
    const dialog = make("dialog", { className: "sheet", id: "consent-sheet" },
      title,
      make("p", { textContent: adding ? "Nothing has been sent yet. If you allow it, this page sends the site one request:" : `Nothing has been sent yet. ${single ? "If you allow it, this site gets" : "Each site you allow gets"} short questions like this one, with different numbers:` }),
      ...sends.map(text => make("code", { className: "sheet-code", textContent: text })),
      make("p", { className: "sheet-small", textContent: "That means: can this dish cook at 180° and wait up to 40 minutes? Your menu, dinner time and other dishes stay here. As with any web request, a site you contact can see your IP address and this page’s address." }),
      make("ul", { className: "sheet-list" }, ...rows),
      make("div", { className: "sheet-buttons" }, all, ...(single ? [] : [some]), none),
    );
    if (adding) dialog.querySelector(".sheet-small").textContent = "That asks for the public recipe on that site. After that, the only other question is whether the dish can bend. As with any web request, the site can see your IP address and this page’s address.";
    dialog.setAttribute("aria-labelledby", "sheet-title");
    const finish = origins => { dialog.close(); dialog.remove(); resolve(origins); };
    const chosen = () => boxes.filter(box => box.checked).map(box => box.value);
    dialog.addEventListener("change", () => { some.disabled = !boxes.some(box => box.checked && !box.disabled); });
    all.addEventListener("click", () => finish(askable.map(entry => entry.origin)));
    some.addEventListener("click", () => finish(chosen()));
    none.addEventListener("click", () => finish([]));
    dialog.addEventListener("cancel", event => { event.preventDefault(); finish([]); });
    document.body.append(dialog);
    dialog.showModal();
  });
}
