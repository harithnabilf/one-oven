// Draws the oven glass, the heat ribbon and the dial from board state.
// Position lives in four custom properties so CSS can turn the glass on its
// side on a phone: --a start and --b length along time, --c and --d across shelves.
import { degrees, fromClock } from "./board.js";

const STOPS = [[140, 0x6d0f12], [160, 0xa3160f], [180, 0xd63a12], [200, 0xf58220], [220, 0xffcb3d], [240, 0xfff0b3], [260, 0xfffbe6]];
const rgb = hex => [hex >> 16, (hex >> 8) & 255, hex & 255];
const light = ([r, g, b]) => [r, g, b].map(v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);

/** One heat scale for the whole page: deep red at 160, orange at 200, pale yellow above 220. */
export function heat(temp) {
  const t = Math.min(260, Math.max(140, temp));
  const high = Math.max(1, STOPS.findIndex(([stop]) => stop >= t));
  const [[t0, c0], [t1, c1]] = [STOPS[high - 1], STOPS[high]];
  const mix = rgb(c0).map((v, i) => Math.round(v + (rgb(c1)[i] - v) * ((t - t0) / (t1 - t0))));
  return { color: `rgb(${mix.join(" ")})`, ink: light(mix) > 0.2 ? "#14201b" : "#ffffff" };
}

/** The number degrees() shows for a temperature, without its unit. */
export const shownTemp = (temp_c, unit) => Number.parseInt(degrees(temp_c, unit), 10);

/** ([180, 200, 220], "C") -> "180, 200 or 220 °C". */
export const spread = (temps, unit, joint = " or ") => {
  const last = degrees(temps.at(-1), unit);
  return temps.length < 2 ? last : `${temps.slice(0, -1).map(temp => shownTemp(temp, unit)).join(", ")}${joint}${last}`;
};

/** A setting in plain words, made from its numbers: "180 °C for 55 min. Can wait 20." */
export const terms = (option, unit) => `${degrees(option.temp_c, unit)} for ${option.minutes} min. ${option.rest_max_min ? `Can wait ${option.rest_max_min}.` : "Cannot wait."}`;

/** 1140 -> "7:00". Dinner is in the evening, so no am or pm. A time before midnight is negative. */
export const face = minutes => {
  const time = ((minutes % 1440) + 1440) % 1440;
  return `${((Math.floor(time / 60) + 11) % 12) + 1}:${String(time % 60).padStart(2, "0")}`;
};

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
/** Text that another site wrote, kept from running into the words around it. */
export const theirs = text => el("bdi", "", text);
const put = (node, props) => { for (const [name, value] of Object.entries(props)) node.style.setProperty(`--${name}`, value); };

/** The plan is finished: a recipe site was asked and nothing is on its way. */
export const isSettled = state => Boolean(state.plan) && !state.busy;

/**
 * Where every dish sits: planned dishes on their shelf. Until the plan is finished the rest
 * are piled on top at their printed time. After that they are out of the oven.
 */
export function arrange(state) {
  const plan = state.plan || state.before;
  const { shelves } = state;
  const placed = plan.placed.map(entry => ({ ...entry, fits: true, lane: 0 }));
  const pile = Array.from({ length: shelves }, () => 0);
  const base = Array.from({ length: shelves }, (_, i) => (placed.some(entry => entry.shelf === i) ? 1 : 0));
  const jammed = (isSettled(state) ? [] : plan.left_out).map(id => {
    const entry = state.jam.find(item => item.id === id);
    let shelf = 0;
    for (let i = 1; i < shelves; i += 1) if (base[i] + pile[i] < base[shelf] + pile[shelf]) shelf = i;
    pile[shelf] += 1;
    return { ...entry, shelf, fits: false, lane: base[shelf] + pile[shelf] - 1 };
  });
  return [...placed, ...jammed].map(entry => {
    const lanes = Math.max(1, base[entry.shelf] + pile[entry.shelf]);
    const lane = lanes - 1 - entry.lane; // lane 0 stands on the rail, so it is drawn lowest
    return { ...entry, lanes, c: (entry.shelf + lane / lanes) / shelves, d: 1 / lanes / shelves };
  });
}

export class OvenView {
  constructor(root) {
    this.root = root;
    const get = id => root.getElementById(id);
    Object.assign(this, { plot: get("plot"), ticks: get("ticks"), rails: get("rails"), dishes: get("dishes"), ribbon: get("ribbon"), out: get("out"), outList: get("out-list"), dinner: get("dinner"), dinnerTime: get("dinner-time"), dial: get("dial"), dialName: get("dial-name") });
    this.nodes = new Map();
    this.unit = "C"; // "C" or "F", for display only
    this.asking = null; // {id, question} while one recipe is being asked
    this.replies = new Map(); // dish id -> its site's own words, while the cooks answer
    this.frozen = null; // time window held still while the dinner line is dragged
    this.#dialFace();
  }

  /** True when the glass is on its side, as on a phone. */
  upright() { return getComputedStyle(this.dinner).cursor === "ns-resize"; }

  /** Minutes shown: whole half hours, at least two hours before dinner on a wide screen. */
  window(state, layout) {
    const serve = fromClock(state.serve);
    const least = this.upright() ? 85 : 115; // a phone has less room to leave empty
    const first = Math.min(...layout.map(entry => entry.start), ...state.jam.map(entry => entry.start), serve - least);
    const span = Math.ceil((serve - first + 5) / 30) * 30;
    return { from: serve - span, to: serve + span * 0.075, serve };
  }

  render(state) {
    const layout = arrange(state);
    const win = this.frozen || this.window(state, layout);
    this.win = win;
    const at = minutes => (minutes - win.from) / (win.to - win.from);
    this.#dinner(fromClock(state.serve), at);
    this.#ticks(win, at);
    this.#rails(state.shelves);
    this.#dishes(state, layout, at);
    this.#leftOut(state);
    this.#ribbon(state, layout, at);
    this.#dialShow(state, layout);
  }

  #dinner(serve, at) {
    put(this.dinner, { a: at(serve) });
    this.dinnerTime.textContent = face(serve);
    this.dinner.setAttribute("aria-valuenow", serve);
    this.dinner.setAttribute("aria-valuetext", face(serve));
  }

  #ticks(win, at) {
    const marks = [];
    for (let t = Math.ceil(win.from / 30) * 30; t < win.to; t += 30) marks.push(t);
    this.ticks.replaceChildren(...marks.map(t => {
      const node = el("span", t % 60 ? "tick" : "tick tick-hour", face(t));
      node.classList.toggle("tick-near", Math.abs(at(t) - at(win.serve)) < 0.07);
      put(node, { a: at(t) });
      return node;
    }));
  }

  #rails(count) {
    if (this.rails.childElementCount === count) return;
    this.rails.replaceChildren(...Array.from({ length: count }, (_, i) => {
      const node = el("span", "rail");
      put(node, { c: (i + 1) / count });
      return node;
    }));
  }

  #dishes(state, layout, at) {
    const seen = new Set();
    for (const entry of layout) {
      const dish = state.dishes.find(item => item.id === entry.id);
      seen.add(entry.id);
      let node = this.nodes.get(entry.id);
      const fresh = !node;
      if (fresh) node = this.#make(dish);
      const { color, ink } = heat(entry.option.temp_c);
      put(node, { a: at(entry.start), b: at(entry.end) - at(entry.start), c: entry.c, d: entry.d, heat: color, on: ink, tilt: entry.fits ? "0deg" : `${[0.9, -0.8, 0.6, -0.5][entry.lane % 4]}deg` });
      const asking = this.asking?.id === entry.id ? this.asking.question : null;
      node.classList.toggle("is-jammed", !entry.fits);
      node.classList.toggle("is-asking", Boolean(asking));
      node.parts.meta.replaceChildren(el("b", "", `${shownTemp(entry.option.temp_c, this.unit)}°`), ` ${entry.option.minutes} min`);
      const wait = fromClock(state.serve) - entry.end;
      if (entry.fits && wait > 0) node.parts.meta.append(el("span", "sr", ","), " ", el("span", "dish-wait", `out ${face(entry.end)}, waits ${wait}`));
      node.parts.place.textContent = entry.fits ? `Shelf ${entry.shelf + 1}, ${face(entry.start)} to ${face(entry.end)}.` : "Does not fit yet.";
      const reply = this.replies.get(entry.id);
      const [line, note] = asking ? [`Can you do ${degrees(asking.temp_c, this.unit)}${asking.rest_min ? ` and wait ${asking.rest_min} min` : ""}?`]
        : reply ? splitNote(reply)
        : isSettled(state) ? inUse(dish, entry, this.unit) : [""];
      const speech = `${line}|${note || ""}|${this.unit}`;
      if (node.said !== speech) {
        node.said = speech;
        const words = el("span");
        if (reply && !asking) words.append(theirs(line), this.unit === "F" ? " (°C)" : ""); // its words stay as sent
        else words.append(line);
        if (note) { const more = el("span", "dish-note", " "); more.append(theirs(note)); words.append(more); }
        node.parts.says.replaceChildren(words);
        node.parts.says.classList.toggle("is-empty", !line);
      }
      if (fresh) this.dishes.append(node);
    }
    for (const [id, node] of this.nodes) if (!seen.has(id)) { node.remove(); this.nodes.delete(id); }
  }

  #make(dish) {
    const node = el("article", "dish");
    node.dataset.dish = dish.id;
    node.parts = { name: el("h3", "dish-name"), meta: el("p", "dish-meta"), place: el("p", "sr"), says: el("p", "dish-says is-empty") };
    node.parts.name.append(theirs(dish.name));
    const inner = el("div", "dish-in");
    inner.append(node.parts.name, node.parts.meta, node.parts.place, node.parts.says);
    node.append(inner);
    this.nodes.set(dish.id, node);
    return node;
  }

  /** Dishes the finished plan has no room for wait above the top shelf, out of the oven. */
  #leftOut(state) {
    const ids = isSettled(state) ? state.plan.left_out : [];
    this.out.hidden = !ids.length;
    this.outList.replaceChildren(...ids.map(id => {
      const { name, printed } = state.dishes.find(dish => dish.id === id);
      const node = el("li");
      node.dataset.dish = id;
      node.append(theirs(name));
      put(node, { heat: heat(printed.temp_c).color });
      return node;
    }));
  }

  /** Shake the dishes that do not fit, once. */
  shudder() {
    for (const node of this.nodes.values()) {
      if (!node.classList.contains("is-jammed")) continue;
      node.classList.remove("is-shaking");
      void node.offsetWidth;
      node.classList.add("is-shaking");
      node.addEventListener("animationend", () => node.classList.remove("is-shaking"), { once: true });
    }
  }

  #ribbon(state, layout, at) {
    const plan = state.plan || state.before;
    let parts;
    if (!plan.left_out.length || isSettled(state)) {
      parts = plan.temps.map(({ from, to, temp_c }) => ({ from, to, temps: [temp_c] }));
    } else {
      const edges = [...new Set(layout.flatMap(entry => [entry.start, entry.end]))].sort((a, b) => a - b);
      parts = [];
      for (let i = 0; i + 1 < edges.length; i += 1) {
        const temps = [...new Set(layout.filter(entry => entry.start < edges[i + 1] && entry.end > edges[i]).map(entry => entry.option.temp_c))].sort((a, b) => a - b);
        const last = parts.at(-1);
        if (!temps.length) continue;
        if (last && last.to === edges[i] && String(last.temps) === String(temps)) last.to = edges[i + 1];
        else parts.push({ from: edges[i], to: edges[i + 1], temps });
      }
    }
    this.ribbon.replaceChildren(...parts.map(({ from, to, temps }) => {
      const node = el("span", temps.length > 1 ? "warm warm-clash" : "warm");
      const width = 10;
      const stripes = temps.map((temp, i) => `${heat(temp).color} ${i * width}px ${(i + 1) * width}px`).join(", ");
      put(node, { a: at(from), b: at(to) - at(from), fill: temps.length > 1 ? `repeating-linear-gradient(115deg, ${stripes})` : heat(temps[0]).color, on: heat(temps[0]).ink });
      const label = `${spread(temps, this.unit)}${temps.length > 1 ? "?" : ""}`;
      node.append(el("b", "", label));
      return node;
    }));
  }

  #dialFace() {
    const svg = (tag, attrs, text) => {
      const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
      if (text) node.textContent = text;
      return node;
    };
    this.svg = svg;
    this.numerals = new Map();
    const point = (temp, r) => { const a = ((temp - 200) * 2.6 * Math.PI) / 180; return [Math.sin(a) * r, -Math.cos(a) * r]; };
    this.dial.replaceChildren();
    for (let t = 150; t <= 250; t += 5) {
      const [x1, y1] = point(t, 78), [x2, y2] = point(t, t % 20 ? 83 : 88);
      this.dial.append(svg("line", { x1, y1, x2, y2, class: t % 20 ? "dial-tick" : "dial-tick dial-tick-big" }));
    }
    for (const t of [160, 180, 200, 220, 240]) {
      const [x, y] = point(t, 94);
      const side = t === 200 ? "middle" : t < 200 ? "end" : "start";
      const node = svg("text", { x, y: t === 200 ? y - 1 : y + 6, "text-anchor": side, class: "dial-n" }, String(t));
      this.numerals.set(t, node);
      this.dial.append(node);
    }
    this.dial.append(svg("circle", { r: 72, class: "dial-ring" }), svg("circle", { r: 62, class: "dial-knob" }), svg("circle", { r: 46, class: "dial-cap" }));
    this.hands = svg("g", {});
    this.dial.append(this.hands);
  }

  #dialShow(state, layout) {
    const plan = state.plan || state.before;
    const jammed = plan.left_out.length > 0 && !isSettled(state);
    this.plot.classList.toggle("is-ready", !jammed && plan.placed.length > 0);
    put(this.plot, { glow: heat(plan.temps.at(-1)?.temp_c ?? 180).color });
    const temps = jammed ? [...new Set(layout.map(entry => entry.option.temp_c))].sort((a, b) => a - b) : [...new Set(plan.temps.map(part => part.temp_c))];
    for (const [temp, node] of this.numerals) {
      node.classList.toggle("is-on", temps.includes(temp));
      node.textContent = shownTemp(temp, this.unit);
    }
    while (this.hands.childElementCount > Math.max(1, temps.length)) this.hands.lastChild.remove();
    while (this.hands.childElementCount < temps.length) this.hands.append(this.svg("line", { x1: 0, y1: -30, x2: 0, y2: -60, class: "dial-hand" }));
    [...this.hands.children].forEach((hand, i) => {
      hand.style.transform = `rotate(${((temps[i] ?? 200) - 200) * 2.6}deg)`;
      hand.style.stroke = heat(temps[i] ?? 200).color;
    });
    const words = !temps.length ? `Oven off, °${this.unit}`
      : jammed ? (temps.length > 3 ? `${temps.length} settings wanted, °${this.unit}` : `${spread(temps, this.unit)}${temps.length > 1 ? "?" : ""}`)
      : temps.length > 1 ? spread(temps, this.unit, ", then ") : `${degrees(temps[0], this.unit)} all the way`;
    this.dialName.textContent = words;
    this.dial.setAttribute("aria-label", `Oven temperature: ${words}`);
  }
}

/** Split a spoken line after its last number, so a small block can drop the serving note. */
export function splitNote(text) {
  const lines = text.match(/[^.?!]+[.?!]+\s*|[^.?!]+$/g) || [text];
  const last = lines.findLastIndex(part => /\d/.test(part));
  const cut = last < 0 ? lines.length : last + 1;
  return [lines.slice(0, cut).join("").trim(), lines.slice(cut).join("").trim()];
}

/** [what is true of the setting in use, the site's own note on it]. */
export function inUse(dish, { option, note }, unit) {
  if (option.printed) return [dish.askable ? "As printed." : "As printed. No agent to ask.", ""];
  return [terms(option, unit), note || ""];
}
