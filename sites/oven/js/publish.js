/**
 * "Give your recipe an agent": turns a pasted recipe page into a small agent site.
 *
 * Everything runs in this tab. The page only ever fetches its own files (the runtime
 * and kit/flex.mjs that go into the ZIP), and publish.html's security policy blocks
 * any other request.
 */

import { LIMITS, RANGE, validateFlex, canItBend } from "../kit/flex.mjs";
import { dishId, fromJsonLd, makeSite, networkName } from "../kit/site.mjs";
import { zip } from "../kit/zip.mjs";

const $ = (id) => document.getElementById(id);

/** Address used in the preview until the visitor types a real one. */
const EXAMPLE_ORIGIN = "https://oven.yourblog.com";

/** A stand-in network name, used only to list the files before the real name is known. */
const NETWORK_SLOT = "network_slot";

/** The three number fields of a setting row, in the order they are shown. */
const NUMBERS = ["temp_c", "minutes", "rest_max_min"];

/** The same heat scale as the board (js/oven-view.js): deep red at 160, orange at 200, pale yellow above 220. */
const HEAT = [[140, "#6d0f12"], [160, "#a3160f"], [180, "#d63a12"], [200, "#f58220"], [220, "#ffcb3d"], [240, "#fff0b3"], [260, "#fffbe6"]];

/** What each file in the ZIP is for, in plain words. The first match wins. */
const FILE_NOTES = [
  [/^index\.html$/, "Your recipe page, with a box to ask it questions"],
  [/^recipe-data\.js$/, "Your recipe, and the settings and limits from step 2"],
  [/^flex\.json$/, "All your settings in one table, for other sites to read"],
  [/^agent-manifest\.json$/, "Says that this site has an agent, and what it can do"],
  [/\.network\.json$/, "The agent itself, as browsers and other agents load it"],
  [/\.hocon$/, "The same agent in a form that is easier to read"],
  [/-actions\.js$|^bridge\/|^kit\//, "Answers \u201ccan it bend?\u201d on your page, and for agents on other sites"],
  [/^(ask-recipe|site)\.js$|\.css$/, "The question box, the chat and how they look"],
  [/^links\.json$|^agent-mcp\.json$|^\.well-known\//, "Discovery files for other agent sites"],
  [/^_headers$/, "Host settings, so other sites may read these files"],
  [/^runtime\//, "The official Agentic Web runtime, which runs the agent in the browser"],
];

/**
 * The sample: the JSON-LD from the recipe page of Allium House, one of the demo sites,
 * and the settings that site declares. Both were written for this demo.
 */
const SAMPLE_FLEX = {
  bends: [{ temp_c: 180, minutes: 45, rest_max_min: 40, note: "Start it on a hot tray and the base stays crisp." }],
  limit: { min_temp_c: 180, max_temp_c: 200, text: "Under 180 the base goes soft." },
};
const SAMPLE_JSON_LD = `{
  "@context": "https://schema.org",
  "@type": "Recipe",
  "name": "Onion and cheese tart",
  "url": "https://allium-house.example/",
  "description": "Four onions cooked down until sweet, set in a cheese custard in a thin crisp case.",
  "publisher": {
    "@type": "Organization",
    "name": "Allium House"
  },
  "recipeCategory": "Main course",
  "recipeYield": "6 slices",
  "prepTime": "PT1H",
  "cookTime": "PT35M",
  "tool": [
    "23 cm loose-bottomed tart tin",
    "Heavy baking tray"
  ],
  "recipeIngredient": [
    "4 large onions, about 700 g, thinly sliced",
    "40 g butter",
    "1 tbsp olive oil",
    "1 tsp thyme leaves",
    "320 g sheet of ready-rolled shortcrust pastry",
    "3 eggs",
    "200 ml double cream",
    "120 g Gruyère, grated",
    "Salt, black pepper and a little nutmeg"
  ],
  "recipeInstructions": [
    {
      "@type": "HowToStep",
      "text": "Melt the butter with the oil in a wide pan. Add the onions and a good pinch of salt. Cook on a low heat for 30 minutes, stirring now and then, until soft and golden. Stir in the thyme."
    },
    {
      "@type": "HowToStep",
      "text": "Line the tart tin with the pastry and trim the edge. Prick the base with a fork and chill the case for 20 minutes."
    },
    {
      "@type": "HowToStep",
      "text": "Put the baking tray on the oven shelf and heat the oven to 200 °C."
    },
    {
      "@type": "HowToStep",
      "text": "Beat the eggs with the cream and most of the cheese. Season with pepper and nutmeg."
    },
    {
      "@type": "HowToStep",
      "text": "Spread the onions in the case, pour over the egg mix and scatter the rest of the cheese on top."
    },
    {
      "@type": "HowToStep",
      "text": "Set the tin on the hot tray and bake for 35 minutes, until the middle only just wobbles."
    },
    {
      "@type": "HowToStep",
      "text": "Let the tart stand for 10 minutes, then lift it out of the tin and slice it."
    },
    {
      "@type": "HowToTip",
      "text": "Mature Cheddar or Comté can take the place of the Gruyère, at the same weight."
    },
    {
      "@type": "HowToTip",
      "text": "Red onions work too, and turn the filling a soft pink."
    },
    {
      "@type": "HowToTip",
      "text": "To prepare ahead, cook the onions up to two days before and keep them in the fridge."
    },
    {
      "@type": "HowToTip",
      "text": "The times here are for a 23 cm tin. This recipe has no times for other sizes."
    }
  ]
}`;

/** Convert °F to the °C an oven chart gives: 350 is 180, 400 is 200. */
export function toCelsius(f) {
  return Math.round(((f - 32) * 5) / 9 / 10) * 10;
}

/** Convert °C to the °F an oven chart gives, or the nearest 5 when the chart has no match. */
export function toFahrenheit(c) {
  const exact = (c * 9) / 5 + 32;
  const chart = Math.round(exact / 25) * 25;
  return toCelsius(chart) === c ? chart : Math.round(exact / 5) * 5;
}

/** Colour for a temperature on the shared heat scale. */
function heat(temp) {
  const low = HEAT.findLast(([t]) => t <= temp) ?? HEAT[0];
  const high = HEAT.find(([t]) => t >= temp) ?? HEAT.at(-1);
  const share = high[0] === low[0] ? 0 : Math.min(1, Math.max(0, (temp - low[0]) / (high[0] - low[0])));
  const part = (hex, i) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return [0, 1, 2].map((i) => Math.round(part(low[1], i) + (part(high[1], i) - part(low[1], i)) * share));
}

/** Set the tile colour and a text colour that reads on it. */
function paintHeat(element, temp) {
  if (!Number.isFinite(temp)) {
    for (const name of ["--tile", "--tile-ink", "--tile-edge"]) element.style.removeProperty(name);
    return;
  }
  const rgb = heat(temp);
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Black or white, whichever has the higher contrast. One of them is always above 4.5 to 1.
  element.style.setProperty("--tile", `rgb(${rgb.join(" ")})`);
  element.style.setProperty("--tile-ink", (light + 0.05) / 0.05 > 1.05 / (light + 0.05) ? "#000000" : "#ffffff");
  element.style.setProperty("--tile-edge", "#14201b");
}

/** Create an element with properties and children. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}

/** The page: one state object, and small methods that read it or draw it. */
class PublishPage {
  constructor() {
    this.unit = "c";
    this.recipe = null;
    this.touched = new Set();
    this.limitEdited = { min_temp_c: false, max_temp_c: false };
    this.reset();
  }

  /** Forget the recipe and go back to one empty printed row and one empty bend. */
  reset() {
    this.recipe = null;
    this.fromSample = false;
    this.name = "";
    this.site = "";
    this.rows = [this.blankRow(), this.blankRow()];
    this.limit = { min_temp_c: null, max_temp_c: null, text: "" };
    this.limitEdited = { min_temp_c: false, max_temp_c: false };
    this.touched.clear();
    this.say("download-status", "");
  }

  blankRow() {
    return { temp_c: null, minutes: null, rest_max_min: null, note: "" };
  }

  /** Attach events and draw the first state. */
  start() {
    let timer;
    $("source").addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => this.readSource(), 250);
    });
    $("use-sample").addEventListener("click", () => this.useSample());
    $("clear").addEventListener("click", () => {
      $("source").value = "";
      this.reset();
      this.drawAll();
      this.say("found", "");
      $("source").focus();
    });
    $("open-file").addEventListener("change", (event) => this.openFile(event.target.files[0]));
    $("source").addEventListener("dragover", (event) => { event.preventDefault(); $("source").classList.add("over"); });
    $("source").addEventListener("dragleave", () => $("source").classList.remove("over"));
    $("source").addEventListener("drop", (event) => {
      $("source").classList.remove("over");
      if (!event.dataTransfer.files.length) return;
      event.preventDefault();
      this.openFile(event.dataTransfer.files[0]);
    });
    for (const id of ["name", "site"]) {
      $(id).addEventListener("input", () => { this[id] = $(id).value.trim(); this.update(); });
    }
    for (const radio of document.querySelectorAll('input[name="unit"]')) {
      radio.addEventListener("change", () => { this.unit = radio.value; this.drawAll(); });
      if (radio.checked) this.unit = radio.value;
    }
    $("add-row").addEventListener("click", () => {
      this.rows.push(this.blankRow());
      this.drawRows();
      this.update();
      $(`row-${this.rows.length - 1}-temp_c`).focus();
    });
    for (const side of ["min", "max"]) {
      $(`limit-${side}`).addEventListener("input", (event) => {
        this.limit[`${side}_temp_c`] = this.readTemp(event.target.value);
        this.limitEdited[`${side}_temp_c`] = event.target.value !== "";
        this.update();
      });
    }
    $("limit-text").addEventListener("input", () => { this.limit.text = $("limit-text").value.trim(); this.update(); });
    for (const id of ["ask-temp", "ask-rest"]) $(id).addEventListener("input", () => this.drawAnswer());
    $("origin").addEventListener("input", () => this.update());
    $("publish-table").addEventListener("change", () => this.drawFiles());
    // The build fills in the address of the source code. Without one there is nothing to link to.
    for (const link of document.querySelectorAll("a[data-repo]")) link.hidden = !link.getAttribute("href").startsWith("https://");
    document.addEventListener("focusout", (event) => {
      const key = event.target.dataset?.key;
      if (key && event.target.value !== "") { this.touched.add(key); this.drawProblems(); }
    });
    $("get").addEventListener("submit", (event) => { event.preventDefault(); this.download(); });
    $("copy").addEventListener("click", () => this.copyAddress());
    this.drawAll();
    if ($("source").value.trim()) this.readSource();
  }

  /* Step 1 --------------------------------------------------------------- */

  /** Read a file from the visitor's disk into the text box. Nothing leaves the tab. */
  async openFile(file) {
    if (!file) return;
    if (file.size > 5_000_000) {
      this.say("found", "That file is over 5 MB. Save the page as HTML only and try again.", true);
      return;
    }
    $("source").value = await file.text();
    $("open-file").value = "";
    this.readSource();
  }

  /** Load the sample recipe page and the settings its author declared. */
  useSample() {
    this.reset();
    $("source").value = SAMPLE_JSON_LD;
    this.readSource();
    this.fromSample = true;
    this.rows = [this.rows[0], ...SAMPLE_FLEX.bends.map((bend) => ({ ...this.blankRow(), ...bend }))];
    this.limit = { ...SAMPLE_FLEX.limit };
    this.limitEdited = { min_temp_c: true, max_temp_c: true };
    this.drawAll();
    this.say("found", `Sample loaded: ${this.name}. Its settings are in step 2, so you can ask it straight away.`);
  }

  /** Parse what is in the text box and fill the fields from it. */
  readSource() {
    const text = $("source").value.trim();
    if (!text) {
      this.say("found", "");
      return;
    }
    // The sample's settings belong to the sample, so they never carry over to another recipe.
    if (this.fromSample) this.reset();
    const recipe = fromJsonLd(text);
    if (!recipe.name && !recipe.steps.length && !recipe.ingredients.length) {
      this.recipe = null;
      this.say("found", "No recipe found in that.", true);
      this.drawAll();
      this.drawWarnings(recipe.warnings);
      return;
    }
    this.recipe = recipe;
    this.name = recipe.name;
    this.site = recipe.site;
    this.rows = [{ ...this.blankRow(), ...recipe.printed }, ...this.rows.slice(1)];
    this.touched.add("printed");
    // Say at once when the page's own name is too long. An empty field can wait.
    for (const key of ["name", "site"]) if (this[key]) this.touched.add(key);
    const parts = [this.count(recipe.ingredients, "ingredient"), this.count(recipe.steps, "step")].filter(Boolean);
    this.say("found", `Found ${this.name || "a recipe"}${parts.length ? `, with ${parts.join(" and ")}` : ""}. Check the numbers in step 2.`);
    this.drawAll();
    this.drawWarnings(recipe.warnings);
  }

  /** "6 steps", or an empty string when the list is missing or empty. */
  count(list, word) {
    return list?.length ? `${list.length} ${word}${list.length === 1 ? "" : "s"}` : "";
  }

  drawWarnings(notes) {
    $("warnings").replaceChildren(...notes.map((note) => el("li", { textContent: note })));
    $("warnings").hidden = notes.length === 0;
  }

  /* The record ----------------------------------------------------------- */

  /** Rows after the first that have something typed in them. */
  bends() {
    return this.rows.slice(1).filter((row) => NUMBERS.some((key) => row[key] !== null) || row.note);
  }

  /** Build the Recipe Flex record from the fields as they are now. */
  flex() {
    const setting = (row) => Object.fromEntries(NUMBERS.map((key) => [key, row[key]]));
    const address = this.address();
    return {
      flex_version: 1,
      dish: dishId(this.name),
      name: this.name,
      site: this.site,
      url: `${address.origin ?? EXAMPLE_ORIGIN}/`,
      printed: setting(this.rows[0]),
      bends: this.bends().map((row) => ({ ...setting(row), ...(row.note ? { note: row.note } : {}) })),
      limit: { ...this.limit },
    };
  }

  /** The agent network's name, from the site's name: "Allium House" is allium_house_kitchen. */
  network() {
    return networkName(this.site || "Your site");
  }

  /**
   * Check the address field.
   *
   * @returns {{origin?: string, problem?: string}} The origin with no trailing slash, or what is wrong.
   */
  address() {
    const typed = $("origin").value.trim();
    if (!typed) return { problem: "Type the address where you will put the files." };
    let url;
    try {
      url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`);
    } catch {
      return { problem: "That is not a web address. It looks like https://oven.yourblog.com." };
    }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
      return { problem: "The address has to start with https://, or browsers will block it." };
    }
    if (!local && !url.hostname.includes(".")) {
      return { problem: "That is not a full address. It looks like https://oven.yourblog.com." };
    }
    if (url.pathname !== "/" || url.search || url.hash) {
      return { problem: `Leave out "${url.pathname}${url.search}${url.hash}". The agent needs an address of its own, with no folder.` };
    }
    return { origin: url.origin };
  }

  /** What is wrong with one number of a setting, or an empty string. The ranges are kit/flex.mjs's own. */
  numberProblem(key, value) {
    const [low, high] = { temp_c: RANGE.temp_c, minutes: RANGE.minutes, rest_max_min: RANGE.rest_min }[key];
    const fits = Number.isInteger(value) && value >= low && value <= high;
    if (key === "temp_c") {
      if (value === null) return "Add a temperature.";
      return fits ? "" : `Use a temperature from ${this.temp(low)} to ${this.temp(high)}.`;
    }
    const label = key === "minutes" ? "time in the oven" : "longest wait";
    if (value === null) return `Add the ${label}.`;
    return fits && value % 5 === 0 ? "" : `Give the ${label} in steps of 5 minutes, from ${low} to ${high}.`;
  }

  /** "This name has 120 characters. Use 100 or fewer." */
  tooLong(what, text, most) {
    return `This ${what} has ${text.length} characters. Use ${most} or fewer.`;
  }

  /**
   * Find every problem, field by field.
   *
   * @returns {Map<string, string>} Field key to message. The key "other" holds what the kit's own check adds.
   */
  problems() {
    const found = new Map();
    if (!this.name) found.set("name", "Give the recipe a name.");
    else if (!dishId(this.name)) found.set("name", "Use some letters from a to z in the name. The recipe's id is made from them.");
    else if (this.name.length > LIMITS.name) found.set("name", this.tooLong("name", this.name, LIMITS.name));
    if (!this.site) found.set("site", "Give your site a name.");
    else if (!dishId(this.site)) found.set("site", "Use some letters from a to z in the name. Your agent's address is made from them.");
    else if (this.site.length > LIMITS.site) found.set("site", this.tooLong("name", this.site, LIMITS.site));
    this.rows.forEach((row, index) => {
      if (index > 0 && !this.bends().includes(row)) return;
      for (const key of NUMBERS) {
        const wrong = this.numberProblem(key, row[key]);
        if (wrong) found.set(`row.${index}.${key}`, wrong);
      }
      const twin = this.rows.findIndex((other) => other.temp_c !== null && other.temp_c === row.temp_c && other.minutes === row.minutes && other.rest_max_min === row.rest_max_min);
      if (twin < index && twin >= 0) found.set(`row.${index}.temp_c`, "This is the same as a setting above.");
    });
    const { min_temp_c: min, max_temp_c: max } = this.limit;
    const temps = [this.rows[0], ...this.bends()].map((row) => row.temp_c).filter(Number.isFinite);
    if (min === null) found.set("limit.min_temp_c", "Add a lower limit.");
    else if (temps.length && min > Math.min(...temps)) found.set("limit.min_temp_c", `The lower limit is above your ${this.temp(Math.min(...temps))} setting.`);
    if (max === null) found.set("limit.max_temp_c", "Add an upper limit.");
    else if (temps.length && max < Math.max(...temps)) found.set("limit.max_temp_c", `The upper limit is under your ${this.temp(Math.max(...temps))} setting.`);
    if (!this.limit.text) found.set("limit.text", "Say why in a few words. The agent repeats this when the answer is no.");
    if (found.size === 0) {
      const check = validateFlex(this.flex());
      if (!check.ok) found.set("other", check.errors.join(" "));
    }
    return found;
  }

  /* Drawing -------------------------------------------------------------- */

  /** Read a typed temperature in the current unit as °C, or null. */
  readTemp(text) {
    const value = Number(text);
    if (text.trim() === "" || !Number.isFinite(value)) return null;
    return this.unit === "f" ? toCelsius(value) : Math.round(value);
  }

  /** A °C number in the current unit, without the unit. */
  shown(temp) {
    return this.unit === "f" ? toFahrenheit(temp) : temp;
  }

  /** A °C number as text in the current unit. */
  temp(temp) {
    return `${this.shown(temp)} °${this.unit.toUpperCase()}`;
  }

  say(id, text, bad = false) {
    $(id).textContent = text;
    $(id).classList.toggle("bad", bad);
  }

  /** Redraw everything, fields included. */
  drawAll() {
    $("name").value = this.name;
    $("site").value = this.site;
    $("limit-text").value = this.limit.text;
    $("clear").hidden = !$("source").value;
    $("unit-note").hidden = this.unit !== "f";
    for (const unit of document.querySelectorAll(".limits .unit")) unit.textContent = `°${this.unit.toUpperCase()}`;
    if (!this.recipe) this.drawWarnings([]);
    this.drawRows();
    this.drawLimits();
    this.update();
  }

  /** Build the setting rows. Called when their number or the unit changes, not on every key. */
  drawRows() {
    $("rows").replaceChildren(...this.rows.map((row, index) => this.drawRow(row, index)));
  }

  /** Wrap an input with its unit at the right-hand end. */
  withUnit(input, text) {
    const unit = el("span", { className: "unit", textContent: text });
    unit.setAttribute("aria-hidden", "true");
    return el("div", { className: "with-unit" }, input, unit);
  }

  drawRow(row, index) {
    const id = (key) => `row-${index}-${key}`;
    const number = (key, label, props) => {
      const input = el("input", { type: "number", inputMode: "numeric", id: id(key), value: row[key] === null ? "" : key === "temp_c" ? this.shown(row[key]) : row[key], ...props });
      input.dataset.key = `row.${index}.${key}`;
      input.setAttribute("aria-describedby", `row-${index}-problem`);
      input.addEventListener("input", () => {
        const value = Number(input.value);
        row[key] = key === "temp_c" ? this.readTemp(input.value) : input.value.trim() === "" || !Number.isFinite(value) ? null : value;
        this.update();
      });
      return { input, label: el("label", { htmlFor: id(key), textContent: label }) };
    };
    const temp = number("temp_c", "Oven", { step: this.unit === "f" ? 25 : 10 });
    const minutes = number("minutes", "Time in oven", { step: 5, min: 5 });
    const rest = number("rest_max_min", "Longest wait", { step: 5, min: 0 });
    const node = el("div", { className: "row", role: "group", "aria-labelledby": id("kind") },
      el("p", { className: "kind", id: id("kind"), textContent: index === 0 ? "As printed" : this.rows.length > 2 ? `It can also do (${index})` : "It can also do" }),
      el("div", { className: "field temp" }, temp.label, el("div", { className: "tile" }, temp.input, el("span", { className: "unit", textContent: `°${this.unit.toUpperCase()}` })), el("span", { className: "also", id: id("also") })),
      el("div", { className: "field minutes" }, minutes.label, this.withUnit(minutes.input, "min")),
      el("div", { className: "field rest" }, rest.label, this.withUnit(rest.input, "min")));
    if (index > 0) {
      const drop = el("button", { type: "button", className: "drop", textContent: "\u00d7", title: "Remove this setting" });
      drop.setAttribute("aria-label", `Remove setting ${index}`);
      drop.addEventListener("click", () => {
        this.rows.splice(index, 1);
        for (const key of [...this.touched]) if (key.startsWith("row.") && !key.startsWith("row.0.")) this.touched.delete(key);
        this.drawRows();
        this.update();
        $("add-row").focus();
      });
      const note = el("input", { type: "text", id: id("note"), value: row.note, maxLength: LIMITS.note, autocomplete: "off", placeholder: "A tip for this setting, if there is one" });
      note.setAttribute("aria-label", "Tip for this setting");
      note.addEventListener("input", () => { row.note = note.value.trim(); this.update(); });
      node.append(drop, el("div", { className: "field note" }, note));
    }
    const bar = el("div", { className: "bar" }, el("i"), el("b"));
    bar.setAttribute("aria-hidden", "true");
    node.append(bar, el("p", { className: "problem", id: `row-${index}-problem`, hidden: true }));
    return node;
  }

  /** Until the visitor edits a limit, it follows the lowest and highest setting. */
  drawLimits() {
    const temps = [this.rows[0], ...this.bends()].map((row) => row.temp_c).filter(Number.isFinite);
    for (const [side, pick] of [["min", Math.min], ["max", Math.max]]) {
      const key = `${side}_temp_c`;
      if (!this.limitEdited[key]) this.limit[key] = temps.length ? pick(...temps) : null;
      if (document.activeElement !== $(`limit-${side}`)) {
        $(`limit-${side}`).value = this.limit[key] === null ? "" : this.shown(this.limit[key]);
      }
    }
  }

  /** Refresh everything that follows from the fields, without touching the fields themselves. */
  update() {
    this.rows.forEach((row, index) => {
      const node = $("rows").children[index];
      paintHeat(node, row.temp_c);
      node.style.setProperty("--bake", `${Math.min(100, (row.minutes ?? 0) / 1.5)}%`);
      node.style.setProperty("--hold", `${Math.min(100, (row.rest_max_min ?? 0) / 1.5)}%`);
      $(`row-${index}-also`).textContent = this.unit === "f" && row.temp_c !== null ? `${row.temp_c} °C` : "";
    });
    this.drawLimits();
    this.drawProblems();
    this.drawTicks();
    this.drawAnswer();
    this.drawFiles();
    $("flex-preview").textContent = JSON.stringify(this.flex(), null, 2);
  }

  /** Show problems, but only for fields the visitor has finished with. */
  drawProblems() {
    const found = this.problems();
    const known = (key) => this.touched.has(key) || this.touched.has("all") || (key.startsWith("row.0.") && this.touched.has("printed"));
    const shown = new Map([...found].filter(([key]) => known(key) || key === "other"));
    for (const input of document.querySelectorAll("[data-key]")) {
      if (shown.has(input.dataset.key)) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    }
    const show = (id, text) => { $(id).textContent = text; $(id).hidden = !text; };
    show("name-problem", shown.get("name") ?? "");
    show("site-problem", shown.get("site") ?? "");
    this.rows.forEach((_, index) => show(`row-${index}-problem`, NUMBERS.map((key) => shown.get(`row.${index}.${key}`)).filter(Boolean).join(" ")));
    const rest = [...shown].filter(([key]) => key.startsWith("limit.") || key === "other").map(([, text]) => el("li", { textContent: text }));
    $("problems").replaceChildren(...rest);
    $("problems").hidden = rest.length === 0;
    const { problem } = this.address();
    const showAddress = Boolean(problem) && known("origin");
    show("origin-problem", showAddress ? problem : "");
    $("origin").toggleAttribute("aria-invalid", false);
    if (showAddress) $("origin").setAttribute("aria-invalid", "true");
    return found;
  }

  /** Settings that are complete and valid, so the agent could answer with them. */
  settings() {
    return [this.rows[0], ...this.bends()].filter((row) => NUMBERS.every((key) => !this.numberProblem(key, row[key])));
  }

  /** Stretch the temperature slider to cover the recipe, and mark the declared settings on it. */
  drawTicks() {
    const temps = [...new Set(this.settings().map((row) => row.temp_c))].filter((t) => t >= 100 && t <= 260);
    const slider = $("ask-temp");
    slider.min = Math.min(140, ...temps);
    slider.max = Math.max(240, ...temps);
    const span = slider.max - slider.min;
    $("ticks").replaceChildren(...temps.map((temp) => {
      const tick = el("span", { textContent: this.shown(temp) });
      tick.style.left = `${((temp - slider.min) / span) * 100}%`;
      return tick;
    }));
  }

  /** Ask the record the question on the sliders, with the same function the published agent uses. */
  drawAnswer() {
    const asked = { temp_c: Number($("ask-temp").value), rest_min: Number($("ask-rest").value) };
    $("ask-temp-out").textContent = this.temp(asked.temp_c);
    $("ask-rest-out").textContent = `${asked.rest_min} min`;
    $("ask-temp").setAttribute("aria-valuetext", this.temp(asked.temp_c));
    $("ask-rest").setAttribute("aria-valuetext", `${asked.rest_min} minutes`);
    const complete = this.settings();
    const ready = complete.includes(this.rows[0]);
    let answer = null;
    if (ready) {
      const flex = this.flex();
      const keep = ({ temp_c, minutes, rest_max_min, note }) => ({ temp_c, minutes, rest_max_min, ...(note ? { note } : {}) });
      flex.bends = complete.slice(1).map(keep);
      if (!this.limit.text) delete flex.limit;
      try {
        answer = canItBend(flex, asked);
      } catch {
        answer = null;
      }
    }
    const shelf = $("shelf");
    if (!answer) {
      this.place($("block"), 100, 0, "");
      this.place($("wait"), 100, 0, "");
      $("says").textContent = this.recipe ? "Finish the \u201cAs printed\u201d line in step 2 and it answers here." : "Paste a recipe, or use the sample, and it answers here.";
      $("offer").textContent = "";
      document.querySelector(".glass").style.removeProperty("--glow");
      return;
    }
    $("says").textContent = `\u201c${answer.says}\u201d`;
    const { offer } = answer;
    const lead = answer.answer === "yes" ? "It fits" : answer.answer === "counter" ? "It offers instead" : "It stays as printed";
    const inUnit = this.unit === "f" ? `${this.temp(offer.temp_c)} (${offer.temp_c} °C)` : this.temp(offer.temp_c);
    $("offer").textContent = `${lead}: ${inUnit}, ${offer.minutes} min in the oven, ${offer.rest_max_min ? `waits up to ${offer.rest_max_min} min` : "then straight to the table"}.`;
    const rest = Math.min(asked.rest_min, offer.rest_max_min);
    const scale = 100 / Math.max(120, offer.minutes + rest);
    paintHeat(shelf, offer.temp_c);
    this.place($("block"), 100 - (rest + offer.minutes) * scale, offer.minutes * scale, `${offer.minutes} min at ${this.shown(offer.temp_c)}`);
    this.place($("wait"), 100 - rest * scale, rest * scale, rest >= 15 ? `waits ${rest}` : "");
    document.querySelector(".glass").style.setProperty("--glow", `rgb(${heat(offer.temp_c).map((v) => Math.round(v * 0.42)).join(" ")})`);
  }

  place(node, left, width, text) {
    node.style.setProperty("--left", `${left}%`);
    node.style.setProperty("--width", `${width}%`);
    node.textContent = text;
  }

  /** List the files and addresses with the visitor's own names in them. */
  drawFiles() {
    const network = this.network();
    const origin = this.address().origin ?? EXAMPLE_ORIGIN;
    $("check-url").textContent = `${origin}/agent-manifest.json`;
    $("network-url").textContent = `${origin}/${network}`;
    this.listFiles(this.expectedPaths().map((path) => path.replace(NETWORK_SLOT, network)));
  }

  /** True when the author wants every setting public as one table. */
  publishTable() {
    return $("publish-table").checked;
  }

  /** The files a ZIP will hold, asked of makeSite itself so this list cannot drift from it. */
  expectedPaths() {
    const publishTable = this.publishTable();
    this.paths ??= {};
    if (!this.paths[publishTable]) {
      const printed = { temp_c: 200, minutes: 30, rest_max_min: 0 };
      const flex = { flex_version: 1, dish: "dish", name: "Dish", printed, bends: [], limit: { min_temp_c: 200, max_temp_c: 200, text: "Example." } };
      const site = makeSite({ recipe: { ingredients: [], steps: [], printed }, flex, network: NETWORK_SLOT, brand: "Site", origin: EXAMPLE_ORIGIN, publishTable });
      this.paths[publishTable] = [...site.keys(), "kit/flex.mjs", "runtime/"];
    }
    return this.paths[publishTable];
  }

  /** Group the paths by what they are for. */
  listFiles(paths) {
    const noteFor = (path) => FILE_NOTES.find(([pattern]) => pattern.test(path))?.[1] ?? "Other files the page needs";
    const groups = new Map(FILE_NOTES.map(([, note]) => [note, []]));
    for (const path of paths) groups.set(noteFor(path), [...(groups.get(noteFor(path)) ?? []), path]);
    $("inside").replaceChildren(...[...groups].filter(([, files]) => files.length).flatMap(([note, files]) => {
      const names = new Set(files.map((file) => file.match(/^[^/]+\//)?.[0] ?? file));
      return [el("dt", { textContent: [...names].join(", ") }), el("dd", { textContent: note })];
    }));
  }

  /* Step 3 --------------------------------------------------------------- */

  /**
   * Put the whole site together in memory.
   *
   * @param {string} origin The address it will live at.
   * @returns {Promise<Map<string, string|Uint8Array>>} Every file, by path.
   */
  async build(origin) {
    const flex = this.flex();
    const recipe = { ingredients: [], steps: [], ...this.recipe, name: this.name, site: this.site, printed: flex.printed };
    const files = new Map(makeSite({ recipe, flex, network: this.network(), brand: this.site, origin, publishTable: this.publishTable() }));
    const own = async (path) => {
      const response = await fetch(path);
      if (!response.ok) throw new Error(`${path} did not load (${response.status}).`);
      return response;
    };
    const runtime = (await (await own("./runtime-files.json")).json()).map((path) => path.replace(/^(\.\/)?runtime\//, ""));
    await Promise.all(runtime.map(async (path) => {
      files.set(`runtime/${path}`, new Uint8Array(await (await own(`./runtime/${path}`)).arrayBuffer()));
    }));
    files.set("kit/flex.mjs", await (await own("./kit/flex.mjs")).text());
    return files;
  }

  /** Check everything, then build the ZIP and hand it to the browser as a download. */
  async download() {
    this.touched.add("all");
    const found = this.drawProblems();
    const { origin, problem } = this.address();
    if (!this.recipe) {
      this.say("download-status", "Paste your recipe page in step 1 first. The agent reads the ingredients and steps from it.", true);
      $("source").focus();
      return;
    }
    if (found.size || problem) {
      this.say("download-status", found.size ? "Something in step 1 or 2 still needs fixing. It is marked in red." : problem, true);
      (document.querySelector('.steps [aria-invalid="true"]') ?? $("origin")).focus();
      return;
    }
    $("download").disabled = true;
    this.say("download-status", "Building the ZIP in this tab.");
    try {
      const files = await this.build(origin);
      const blob = new Blob([zip(files)], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const name = `${dishId(this.site)}-agent-site.zip`;
      const link = el("a", { href: url, download: name });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      this.say("download-status", `Saved ${name}: ${files.size} files, ${Math.round(blob.size / 1024)} KB. The next steps are below.`);
    } catch (error) {
      this.say("download-status", `The ZIP was not made. ${error.message}`, true);
    } finally {
      $("download").disabled = false;
    }
  }

  /** Copy the agent's address, or select it when the browser says no. */
  async copyAddress() {
    try {
      await navigator.clipboard.writeText($("network-url").textContent);
      $("copy").textContent = "Copied";
      setTimeout(() => { $("copy").textContent = "Copy"; }, 2000);
    } catch {
      getSelection().selectAllChildren($("network-url"));
    }
  }
}

if (typeof document !== "undefined") new PublishPage().start();
