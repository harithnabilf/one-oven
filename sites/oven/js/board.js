// The board: every fact the page and its agents share. No DOM in here.
// The page's own controls and the agent actions call the same methods.
import { solve, jam } from "../kit/solve.mjs";
import { negotiate, worthAsking } from "../kit/ask.mjs";
import { Partners, readSiteAddress } from "./partners.js";

export const DEFAULTS = { serve: 19 * 60, shelves: 3 };
export const CHANGE_MIN = 10; // empty minutes the plan leaves between two temperatures
const LOOK_BACK = 300; // the plan may start up to five hours before dinner
const MOST_SHELVES = 4;
const MOST_DISHES = 8;
const MOST_OFFERS = 12; // per dish, as many as a Recipe Flex record can hold

export const toClock = minutes => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
export const fromClock = text => {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(text).trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};
/** A temperature with its unit. Every fact is kept in Celsius. Fahrenheit is for reading only, to the nearest 5. */
export const degrees = (temp_c, unit = "C") => (unit === "F" ? `${Math.round((temp_c * 1.8 + 32) / 5) * 5} °F` : `${temp_c} °C`);

const copy = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const no = reason => ({ ok: false, reason });
const optionOf = ({ temp_c, minutes, rest_max_min }, printed) => ({ temp_c, minutes, rest_max_min, printed });
const same = (a, b) => a.temp_c === b.temp_c && a.minutes === b.minutes && a.rest_max_min === b.rest_max_min;
const plainName = text => String(text).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const BUSY = "The cooks are answering. Wait for the plan.";
const whyNotQuestion = ({ temp_c, rest_min }) => {
  if (!Number.isInteger(temp_c) || temp_c < 100 || temp_c > 260) return "Ask for a temperature from 100 to 260 °C.";
  return Number.isInteger(rest_min) && rest_min >= 0 && rest_min <= 180 ? null : "Ask for a wait of 0 to 180 minutes.";
};

export class Board extends EventTarget {
  constructor({ partners = new Partners() } = {}) {
    super();
    this.partners = partners;
    this.partners.addEventListener?.("note", () => this.#tell()); // the log never lags behind what was sent
    this.on_event = null; // the page sets this so agent-made plans animate too
    this.sites = [];
    this.initial = [];
    this.serve = DEFAULTS.serve;
    this.shelves = DEFAULTS.shelves;
    this.busy = false;
    this.#clear();
  }

  #clear() {
    // No prototype, because a dish of another site may be called "constructor".
    this.offers = Object.create(null);
    this.silent = Object.create(null);
    this.transcript = [];
    this.asked = false;
    this.exhausted = false; // true when no question is left that could help this plan
    this.fix = null; // {shelves, placed} when one more shelf would help
  }

  #tell() { this.dispatchEvent(new Event("change")); }

  /** Load partners.json. Every dish starts on, at its printed time. */
  load(partners) {
    this.initial = copy(partners);
    this.sites = copy(partners).map(site => ({ ...site, on: true }));
    this.#clear();
    this.#changed();
    return this.state();
  }

  site(dish) { return this.sites.find(site => site.dish === dish || site.id === dish); }

  #on() { return this.sites.filter(site => site.on); }

  #options(site) { return [optionOf(site.printed, true), ...(this.offers[site.dish] || []).map(offer => optionOf(offer, false))]; }

  #oven(shelves = this.shelves) { return { serve: this.serve, shelves, earliest: Math.max(0, this.serve - LOOK_BACK), change_min: CHANGE_MIN }; }

  #solve(options, { sites = this.#on(), shelves } = {}) {
    return solve({ ...this.#oven(shelves), items: sites.map(site => ({ id: site.dish, options: options(site) })) });
  }

  /** What negotiate() and worthAsking() need to know. `may` says which sites can be asked. */
  #talks(may) {
    const on = this.#on();
    return {
      ...this.#oven(),
      items: on.map(site => ({ id: site.dish, printed: site.printed, askable: may(site) })),
      known: Object.fromEntries(on.map(site => [site.dish, this.#options(site)])),
      history: this.transcript,
    };
  }

  #dress(plan) {
    if (!plan) return null;
    return { ...plan, placed: plan.placed.map(entry => {
      const site = this.site(entry.id);
      const offer = entry.option.printed ? null : (this.offers[entry.id] || []).find(one => same(one, entry.option));
      return { ...entry, name: site.name, site: site.site, note: offer?.note || "", in: toClock(entry.start), out: toClock(entry.end) };
    }) };
  }

  /** rigid: no agent. silent: no usable reply. asked: answered. declined: not allowed. unasked: the rest. */
  #status(site) {
    if (!site.network_url) return "rigid";
    if (this.silent[site.dish]) return "silent";
    if (this.transcript.some(line => line.id === site.dish)) return "asked";
    return this.partners.isDeclined?.(site) ? "declined" : "unasked";
  }

  /** Plain JSON for the page and for get_board. */
  state() {
    const on = this.#on();
    const plan = this.asked ? this.#dress(this.plan) : null;
    return copy({
      serve: toClock(this.serve),
      shelves: this.shelves,
      ready: (plan || this.before)?.placed.length ?? 0,
      total: on.length,
      busy: this.busy,
      exhausted: this.exhausted,
      fix: this.fix,
      dishes: this.sites.map(site => ({
        id: site.dish, name: site.name, site: site.site, page: site.page, network_url: site.network_url, swatch: site.swatch,
        on: site.on, askable: Boolean(site.network_url), allowed: Boolean(this.partners.isAllowed(site)), printed: site.printed,
        status: this.#status(site),
        silent_reason: this.silent[site.dish] || null,
        offers: this.offers[site.dish] || [],
      })),
      jam: this.jammed,
      before: this.#dress(this.before),
      plan,
      transcript: this.transcript,
      left_page: this.partners.leftPage,
    });
  }

  /** Work everything out again, then tell the page. The page is told even if the work fails. */
  #changed() {
    try {
      const printed = site => [optionOf(site.printed, true)];
      this.jammed = jam({ serve: this.serve, items: this.#on().map(site => ({ id: site.dish, options: printed(site) })) });
      this.before = this.#solve(printed);
      this.plan = this.#solve(site => this.#options(site));
      this.#advise();
    } finally {
      this.#tell();
    }
  }

  /** Is there anything left that would help: one more shelf, or one more question? */
  #advise() {
    this.fix = null;
    this.exhausted = false;
    if (this.busy || !this.plan.left_out.length) return;
    if (this.shelves < MOST_SHELVES) {
      const placed = this.#solve(site => this.#options(site), { shelves: this.shelves + 1 }).placed.length;
      if (placed > this.plan.placed.length) this.fix = { shelves: this.shelves + 1, placed };
    }
    const askable = this.#on().filter(site => site.network_url);
    if (!this.asked || askable.some(site => !this.partners.isAllowed(site) || this.silent[site.dish])) return;
    this.exhausted = worthAsking(this.#talks(site => Boolean(site.network_url))) === null;
  }

  /** End an operation that kept the board busy. */
  #rest() {
    this.busy = false;
    this.#changed();
  }

  #learn(site, { answer, offer, note }) {
    // "no" means as printed, so earlier offers of that dish no longer hold.
    if (answer === "no") { this.offers[site.dish] = []; return; }
    const known = this.offers[site.dish] ||= [];
    if (same(offer, site.printed) || known.some(option => same(option, offer))) return;
    known.push({ ...optionOf(offer, false), note: note || "" });
    if (known.length > MOST_OFFERS) known.shift();
  }

  /** Why these settings cannot be used, or null when they can. */
  whyNotDinner({ serve, shelves } = {}) {
    if (this.busy) return BUSY;
    const minutes = serve === undefined ? this.serve : fromClock(serve);
    if (minutes === null || minutes % 5) return "Dinner time must be HH:MM on a five-minute mark, such as 19:00.";
    if (minutes < 6 * 60) return "Dinner must be 06:00 or later.";
    const count = shelves === undefined ? this.shelves : shelves;
    return Number.isInteger(count) && count >= 1 && count <= MOST_SHELVES ? null : "Shelves must be 1, 2, 3 or 4.";
  }

  setDinner({ serve, shelves } = {}) {
    const reason = this.whyNotDinner({ serve, shelves });
    if (reason) return no(reason);
    if (serve !== undefined) this.serve = fromClock(serve);
    if (shelves !== undefined) this.shelves = shelves;
    this.#changed();
    return { ok: true, ...this.state() };
  }

  setDish({ dish, on } = {}) {
    if (this.busy) return no(BUSY);
    const site = this.site(dish);
    if (!site) return no(`There is no dish called "${dish}" on this board.`);
    if (typeof on !== "boolean") return no("Say if the dish is on: true or false.");
    if (site.on === on) return no(`${site.name} is already ${on ? "on" : "off"} tonight. Nothing changed.`);
    site.on = on;
    this.#changed();
    return { ok: true, ...this.state() };
  }

  /** Ask one dish one question. Shows the permission sheet, with this question, first if needed. */
  async askCook({ dish, temp_c, rest_min } = {}, { signal } = {}) {
    if (this.busy) return no("The cooks are already answering.");
    const site = this.site(dish);
    if (!site) return no(`There is no dish called "${dish}" on this board.`);
    if (!site.network_url) return no(`${site.site} has no agent. Its dish stays as printed.`);
    const question = { temp_c, rest_min };
    const reason = whyNotQuestion(question);
    if (reason) return no(reason);
    const known = this.transcript.findLast(line => line.id === site.dish && line.question.temp_c === temp_c && line.question.rest_min === rest_min);
    if (known) return { ok: true, answer: copy(known.answer), ready: this.plan.placed.length }; // asked before, so nothing is sent again
    this.busy = true;
    try {
      await this.partners.consent([site], { purpose: "question", question, signal });
      if (!this.partners.isAllowed(site)) return no(`You have not allowed this page to contact ${site.site}.`);
      await this.on_event?.({ type: "question", id: site.dish, question });
      const answer = await this.#ask(site, question, signal);
      await this.on_event?.({ type: "answer", id: site.dish, question, answer });
      return { ok: true, answer, ready: this.plan.placed.length };
    } catch (error) {
      return no(error.message);
    } finally {
      this.#rest();
    }
  }

  /** Send one question and take in what comes back. */
  async #ask(site, question, signal) {
    let answer;
    try {
      answer = await this.partners.ask(site, question, { signal });
    } catch (error) {
      if (!signal?.aborted) this.silent[site.dish] = error.message;
      this.#tell();
      throw error;
    }
    this.#take(site, question, answer);
    return answer;
  }

  #take(site, question, answer) {
    this.asked = true;
    delete this.silent[site.dish];
    this.#learn(site, answer);
    const line = { id: site.dish, name: site.name, site: site.site, question, answer };
    this.transcript.push(line);
    this.#changed();
    line.placed_after = this.plan.placed.length;
  }

  /**
   * Take in an answer a recipe site gave through its own agent in the chat. Only for what
   * readAnswer() returned: nothing else may teach the board a setting.
   */
  hear(answer) {
    const site = this.site(answer.dish);
    const { temp_c, rest_min } = answer.asked;
    if (!site || whyNotQuestion({ temp_c, rest_min })) return false;
    this.#take(site, { temp_c, rest_min }, answer);
    return true;
  }

  /** Ask the recipes, one useful question at a time, until dinner fits. */
  async askAll({ on_event, signal } = {}) {
    if (this.busy) return no("The cooks are already answering.");
    const on = this.#on();
    if (!on.length) return no("Turn on at least one dish first.");
    const tell = async event => { await this.on_event?.(event); await on_event?.(event); };
    this.busy = true;
    try {
      const askable = on.filter(site => site.network_url);
      // No permission is asked for when no question could help.
      if (worthAsking(this.#talks(site => Boolean(site.network_url)))) {
        await this.partners.consent(on, { purpose: "plan", signal });
        if (signal?.aborted) return no("This was stopped before the plan was made.");
        if (!askable.some(site => this.partners.isAllowed(site))) return no("No site was contacted. The plan still uses the printed recipes only.");
      }
      this.asked = true;
      this.#tell();
      let questions = 0;
      await negotiate({
        ...this.#talks(site => Boolean(this.partners.isAllowed(site))),
        ask: (id, question) => { questions += 1; return this.#ask(this.site(id), question, signal); },
        on_event: tell,
        signal,
      });
      if (signal?.aborted) return no("This was stopped before the plan was finished.");
      return { ok: true, ready: this.plan.placed.length, total: on.length, plan: this.#dress(this.plan), questions };
    } catch (error) {
      return no(error.message);
    } finally {
      this.#rest();
    }
  }

  /** Back to the first view. The record of what left the page stays. */
  startOver() {
    if (this.busy) return no(BUSY);
    this.partners.forget();
    this.serve = DEFAULTS.serve;
    this.shelves = DEFAULTS.shelves;
    this.load(this.initial);
    return { ok: true, ...this.state() };
  }

  /**
   * Add any site that shares get_recipe and can_it_bend, by its full agent address or by
   * its plain address. A plain address needs one more public file, agent-manifest.json.
   */
  async addSite(address) {
    if (this.busy) return no(BUSY);
    let where;
    try { where = readSiteAddress(address); } catch (error) { return no(error.message); }
    if (this.sites.length >= MOST_DISHES) return no(`The board holds ${MOST_DISHES} dishes at most.`);
    const taken = () => this.sites.some(site => site.network_url === guest.network_url);
    const host = new URL(where.origin).host;
    const guest = { id: "", site: host, name: "", page: `${where.base}/`, address: where.base, network_url: where.network ? `${where.base}/${where.network}` : null, swatch: "#14201b" };
    if (guest.network_url && taken()) return no("That site is already on the board.");
    this.busy = true;
    try {
      await this.partners.consent([guest], { purpose: where.network ? "recipe" : "find" });
      if (!this.partners.isAllowed(guest)) return no(`${host} was not contacted.`);
      if (!guest.network_url) {
        guest.network_url = await this.partners.find(guest);
        if (taken()) return no("That site is already on the board.");
      }
      this.#name(guest, await this.partners.recipe(guest), host);
      if (guest.printed.minutes > LOOK_BACK) return no(`${guest.name} bakes for ${guest.printed.minutes} minutes. This board only plans the ${LOOK_BACK / 60} hours before dinner.`);
      // Try the plan with this dish first, so a dish that breaks it never joins the board.
      this.#solve(site => this.#options(site), { sites: [...this.#on(), guest] });
      this.sites.push(guest);
      return { ok: true, dish: guest.dish, name: guest.name, site: guest.site };
    } catch (error) {
      return no(error.message);
    } finally {
      this.#rest();
    }
  }

  /**
   * Fill in a guest's names. The visitor always sees the host next to the name a site
   * claims, and a name that is on the board already is never shown twice as it is.
   */
  #name(guest, recipe, host) {
    const usedSite = this.sites.some(site => plainName(site.site) === plainName(recipe.site));
    const usedName = this.sites.some(site => plainName(site.name) === plainName(recipe.name));
    guest.site = recipe.site && !usedSite ? `${recipe.site} (${host})` : host;
    guest.name = usedName ? `${recipe.name} (${host})` : recipe.name;
    guest.printed = recipe.printed;
    guest.their_dish = recipe.dish; // the id its own site knows
    let dish = recipe.dish;
    for (let i = 2; this.site(dish); i += 1) dish = `${recipe.dish}-${i}`;
    Object.assign(guest, { dish, id: dish, on: true });
  }
}

export const board = new Board();
