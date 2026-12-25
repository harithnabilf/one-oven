// The board: every fact the page and its agents share. No DOM in here.
// The page's own controls and the agent actions call the same methods.
import { solve, jam } from "../kit/solve.mjs";
import { negotiate } from "../kit/ask.mjs";
import { Partners, readNetworkUrl } from "./partners.js";

export const DEFAULTS = { serve: 19 * 60, shelves: 3 };
export const CHANGE_MIN = 10; // empty minutes the plan leaves between two temperatures
const LOOK_BACK = 300; // the plan may start up to five hours before dinner

export const toClock = minutes => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
export const fromClock = text => {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(text).trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};
const copy = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const no = reason => ({ ok: false, reason });
const optionOf = ({ temp_c, minutes, rest_max_min }, printed) => ({ temp_c, minutes, rest_max_min, printed });

export class Board extends EventTarget {
  constructor({ partners = new Partners() } = {}) {
    super();
    this.partners = partners;
    this.on_event = null; // the page sets this so agent-made plans animate too
    this.sites = [];
    this.initial = [];
    this.serve = DEFAULTS.serve;
    this.shelves = DEFAULTS.shelves;
    this.busy = false;
    this.#clear();
  }

  #clear() {
    this.offers = {};
    this.silent = {};
    this.transcript = [];
    this.asked = false;
    this.exhausted = false; // true when more questions would not help this plan
  }

  /** Load partners.json. Every dish starts on, at its printed time. */
  load(partners) {
    this.initial = copy(partners);
    this.sites = copy(partners).map(site => ({ ...site, on: true }));
    this.#clear();
    this.#changed();
    return this.state();
  }

  site(dish) { return this.sites.find(site => site.dish === dish || site.id === dish); }

  #options(site) { return [optionOf(site.printed, true), ...(this.offers[site.dish] || [])]; }

  #solve(options) {
    const items = this.sites.filter(site => site.on).map(site => ({ id: site.dish, options: options(site) }));
    return solve({ serve: this.serve, shelves: this.shelves, earliest: Math.max(0, this.serve - LOOK_BACK), change_min: CHANGE_MIN, items });
  }

  #dress(plan) {
    if (!plan) return null;
    return { ...plan, placed: plan.placed.map(entry => {
      const site = this.site(entry.id);
      return { ...entry, name: site.name, site: site.site, in: toClock(entry.start), out: toClock(entry.end) };
    }) };
  }

  /** Plain JSON for the page and for get_board. */
  state() {
    const on = this.sites.filter(site => site.on);
    const plan = this.asked ? this.#dress(this.plan) : null;
    return copy({
      serve: toClock(this.serve),
      shelves: this.shelves,
      ready: (plan || this.before)?.placed.length ?? 0,
      total: on.length,
      busy: this.busy,
      exhausted: this.exhausted,
      dishes: this.sites.map(site => ({
        id: site.dish, name: site.name, site: site.site, page: site.page, network_url: site.network_url, swatch: site.swatch,
        on: site.on, askable: Boolean(site.network_url), printed: site.printed,
        status: !site.network_url ? "rigid" : this.silent[site.dish] ? "silent" : this.transcript.some(line => line.id === site.dish) ? "asked" : "unasked",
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

  #changed() {
    this.jammed = jam({ serve: this.serve, items: this.sites.filter(site => site.on).map(site => ({ id: site.dish, options: [optionOf(site.printed, true)] })) });
    this.before = this.#solve(site => [optionOf(site.printed, true)]);
    this.plan = this.#solve(site => this.#options(site));
    this.dispatchEvent(new Event("change"));
  }

  #learn(id, offer, printed) {
    const known = this.offers[id] ||= [];
    const same = option => option.temp_c === offer.temp_c && option.minutes === offer.minutes && option.rest_max_min === offer.rest_max_min;
    if (!known.some(same) && !same(printed)) known.push(optionOf(offer, false));
  }

  setDinner({ serve, shelves } = {}) {
    if (this.busy) return no("The cooks are answering. Wait for the plan.");
    const minutes = serve === undefined ? this.serve : fromClock(serve);
    if (minutes === null || minutes % 5) return no("Dinner time must be HH:MM on a five-minute mark, such as 19:00.");
    if (minutes < 6 * 60) return no("Dinner must be 06:00 or later.");
    const count = shelves === undefined ? this.shelves : shelves;
    if (!Number.isInteger(count) || count < 1 || count > 4) return no("Shelves must be 1, 2, 3 or 4.");
    this.serve = minutes;
    this.shelves = count;
    this.exhausted = false;
    this.#changed();
    return { ok: true, ...this.state() };
  }

  setDish({ dish, on } = {}) {
    if (this.busy) return no("The cooks are answering. Wait for the plan.");
    const site = this.site(dish);
    if (!site) return no(`There is no dish called "${dish}" on this board.`);
    if (typeof on !== "boolean") return no("Say if the dish is on: true or false.");
    site.on = on;
    this.exhausted = false;
    this.#changed();
    return { ok: true, ...this.state() };
  }

  /** Ask one dish one question. Shows the permission sheet first if needed. */
  async askCook({ dish, temp_c, rest_min } = {}) {
    if (this.busy) return no("The cooks are already answering.");
    const site = this.site(dish);
    if (!site) return no(`There is no dish called "${dish}" on this board.`);
    if (!site.network_url) return no(`${site.site} has no agent. Its dish stays as printed.`);
    if (!Number.isInteger(temp_c) || temp_c < 100 || temp_c > 260) return no("Ask for a temperature from 100 to 260 C.");
    if (!Number.isInteger(rest_min) || rest_min < 0 || rest_min > 180) return no("Ask for a wait of 0 to 180 minutes.");
    this.busy = true;
    try {
      await this.partners.consent([site]);
      if (!this.partners.isAllowed(site)) return no(`You have not allowed this page to contact ${site.site}.`);
      const question = { temp_c, rest_min };
      await this.on_event?.({ type: "question", id: site.dish, question });
      const answer = await this.partners.ask(site, question);
      this.#answered(site, question, answer);
      await this.on_event?.({ type: "answer", id: site.dish, question, answer });
      return { ok: true, answer, ready: this.plan.placed.length };
    } catch (error) {
      return no(error.message);
    } finally {
      this.busy = false;
      this.#changed();
    }
  }

  #answered(site, question, answer) {
    this.asked = true;
    delete this.silent[site.dish];
    this.#learn(site.dish, answer.offer, site.printed);
    this.transcript.push({ id: site.dish, name: site.name, site: site.site, question, answer });
    this.#changed();
    this.transcript.at(-1).placed_after = this.plan.placed.length;
  }

  /** Ask the recipes, one useful question at a time, until dinner fits. */
  async askAll({ on_event } = {}) {
    if (this.busy) return no("The cooks are already answering.");
    const on = this.sites.filter(site => site.on);
    if (!on.length) return no("Turn on at least one dish first.");
    const tell = async event => { await this.on_event?.(event); await on_event?.(event); };
    this.busy = true;
    try {
      const askable = on.filter(site => site.network_url);
      await this.partners.consent(on);
      if (askable.length && !askable.some(site => this.partners.isAllowed(site))) return no("No site was contacted. The plan still uses the printed recipes only.");
      this.asked = true;
      this.dispatchEvent(new Event("change"));
      await negotiate({
        serve: this.serve, shelves: this.shelves, earliest: Math.max(0, this.serve - LOOK_BACK), change_min: CHANGE_MIN,
        items: on.map(site => ({ id: site.dish, printed: site.printed, askable: this.partners.isAllowed(site) })),
        known: Object.fromEntries(on.map(site => [site.dish, this.#options(site)])),
        ask: async (id, question) => {
          const site = this.site(id);
          try {
            const answer = await this.partners.ask(site, question);
            this.#answered(site, question, answer);
            return answer;
          } catch (error) {
            this.silent[id] = error.message;
            this.dispatchEvent(new Event("change"));
            throw error;
          }
        },
        on_event: event => tell(event),
      });
      this.exhausted = this.plan.left_out.length > 0;
      return { ok: true, ready: this.plan.placed.length, total: on.length, plan: this.#dress(this.plan), questions: this.transcript.length };
    } catch (error) {
      return no(error.message);
    } finally {
      this.busy = false;
      this.#changed();
    }
  }

  /** Back to the first view. The record of what left the page stays. */
  startOver() {
    if (this.busy) return no("The cooks are answering. Wait for the plan.");
    this.partners.forget();
    this.serve = DEFAULTS.serve;
    this.shelves = DEFAULTS.shelves;
    this.load(this.initial);
    return { ok: true, ...this.state() };
  }

  /** Add any site that shares get_recipe and can_it_bend. */
  async addSite(network_url) {
    if (this.busy) return no("The cooks are answering. Wait for the plan.");
    let where;
    try { where = readNetworkUrl(network_url); } catch (error) { return no(error.message); }
    const address = `${where.base}/${where.network}`;
    if (this.sites.some(site => site.network_url === address)) return no("That site is already on the board.");
    if (this.sites.length >= 8) return no("The board holds eight dishes at most.");
    const guest = { id: where.network.replaceAll("_", "-"), site: new URL(where.base).host, name: "", page: `${where.base}/`, network_url: address, swatch: "#14201b", sends: "get_recipe {}" };
    this.busy = true;
    try {
      await this.partners.consent([guest]);
      if (!this.partners.isAllowed(guest)) return no(`${guest.site} was not contacted.`);
      const recipe = await this.partners.recipe(guest);
      if (this.site(recipe.dish)) return no(`A dish called ${recipe.dish} is already on the board.`);
      delete guest.sends;
      Object.assign(guest, recipe, { on: true });
      this.sites.push(guest);
      this.exhausted = false;
      return { ok: true, dish: guest.dish, name: guest.name, site: guest.site };
    } catch (error) {
      return no(error.message);
    } finally {
      this.busy = false;
      this.#changed();
    }
  }
}

export const board = new Board();
