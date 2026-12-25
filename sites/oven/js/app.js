// Wires the page to the board. Everything here works without a model or a key.
import { board, DEFAULTS, degrees, fromClock, toClock } from "./board.js";
import { OvenView, face, heat, inUse, shownTemp, splitNote, terms, theirs } from "./oven-view.js";
import { calendarDate, downloadIcs, planSteps } from "./print.js";
import { drawTeam } from "./team.js";

const get = id => document.getElementById(id);
const view = new OvenView(document);
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms)); // reading time, so reduced motion keeps it
const el = (tag, className, ...children) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter(child => child !== null && child !== undefined));
  return node;
};

let shown = null; // last counter value
let running = false; // true from the first question until the plan is finished
let finished = false; // the plan was finished just now, so sum it up once
let answers = 0; // answers in this run
let pressed = false; // the visitor's own button started this run
let modelAsked = false; // the assistant sent at least one of the questions on the board
let unit = "C";
try { if (localStorage.getItem("one-oven-unit") === "F") unit = "F"; } catch { /* storage is blocked: start in Celsius */ }

/* ---- words ---- */

const NUMBERS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"];
const word = n => (NUMBERS[n] || String(n)).toLowerCase();
const Word = n => NUMBERS[n] || String(n);
const plural = (n, one, many = `${one}s`) => (n === 1 ? one : many);
/** A comma goes before the last name too when a name holds "and" itself. */
const list = (words, joint = "and") => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")}${words.some(name => name.includes(" and ")) ? "," : ""} ${joint} ${words.at(-1)}`);
const the = name => `the ${/\p{Lu}/u.test(name.slice(1)) ? name : name[0].toLowerCase() + name.slice(1)}`;

/** Text as nodes, with every name another site chose kept in its own <bdi>. */
function marked(text, state) {
  const names = state.dishes.flatMap(dish => [dish.name, dish.site]).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!names.length) return [text];
  const found = new RegExp(`(${names.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "giu");
  return text.split(found).map((part, i) => (i % 2 ? theirs(part) : part));
}

/* ---- the caption under the glass, and what a screen reader hears ---- */

let caption = null; // nodes that take over the caption for a while
let spokenText = null; // last settled caption, so only a change is announced
const announce = text => { clearTimeout(announce.timer); announce.timer = setTimeout(() => { get("live").textContent = text; }, 150); };
const hush = () => { clearTimeout(say.timer); caption = null; };
/** Show a message for six seconds, or until something on the board changes. */
function say(text) {
  hush();
  caption = [text];
  announce(text);
  say.timer = setTimeout(() => { hush(); render(); }, 6000);
  render();
}

const chip = option => {
  const { color, ink } = heat(option.temp_c);
  const node = el("span", "chip", el("b", "", `${shownTemp(option.temp_c, unit)}°`), ` ${option.minutes} min`);
  node.style.setProperty("--heat", color);
  node.style.setProperty("--on", ink);
  return node;
};

/** Dishes the plan has no room for, and the sites that could still change that. */
function leftOut(state, plan) {
  const on = state.dishes.filter(dish => dish.on);
  return {
    out: on.filter(dish => plan.left_out.includes(dish.id)),
    declined: on.filter(dish => dish.status === "declined"),
    silent: on.filter(dish => dish.status === "silent"),
  };
}

function render() {
  const state = board.state();
  const plan = state.plan || state.before;
  view.unit = unit;
  view.render(state);
  const time = face(fromClock(state.serve));
  const ready = get("ready");
  ready.textContent = state.ready;
  get("total").textContent = state.total;
  get("count-by").textContent = `ready by ${time}`;
  if (shown !== null && state.ready > shown) {
    ready.classList.remove("is-up"); void ready.offsetWidth; ready.classList.add("is-up");
  }
  shown = state.ready;

  if (document.activeElement !== clock) clock.value = state.serve;
  for (const input of document.querySelectorAll("[name=shelves]")) { input.checked = Number(input.value) === state.shelves; input.disabled = state.busy; }
  for (const input of document.querySelectorAll("[name=unit]")) input.checked = input.value === unit;
  document.querySelector(".knob").style.setProperty("--shelf", state.shelves - 1);
  for (const node of document.querySelectorAll(".nudge, #again, #serve")) node.disabled = state.busy;

  const touched = state.plan || state.serve !== toClock(DEFAULTS.serve) || state.shelves !== DEFAULTS.shelves || state.dishes.some(dish => !dish.on);
  get("again").classList.toggle("is-idle", !touched);

  renderProblem(state);
  renderButton(state, plan);
  renderCaption(state, plan, time);
  renderAnswered(state);
  renderSwitches(state);
  renderGave(state, plan);
  renderFridge(state, plan, time);
  renderLog(state);
}

/** The first line of the page: what is wrong with this dinner. */
function renderProblem(state) {
  const on = state.dishes.filter(dish => dish.on);
  const temps = new Set(on.map(dish => dish.printed.temp_c)).size;
  if (on.length < 2) { get("problem").textContent = on.length ? "One recipe has the oven to itself." : "Turn on the dishes you want for dinner."; return; }
  const want = temps === 1 ? `${Word(on.length)} recipes want the oven at the same time.`
    : `${Word(on.length)} recipes want ${word(temps)} different oven temperatures at the same time.`;
  get("problem").textContent = `${want} Ask each recipe’s own site how far its dish can bend.`;
}

/** More shelves are the next step when they surely help, and no site is still waiting for permission. */
const moreShelves = (state, plan) => Boolean(state.plan && state.fix) && !leftOut(state, plan).declined.length
  && (state.exhausted || state.fix.placed === state.total);

/** One main button. It always offers a step that can still change something. */
function renderButton(state, plan) {
  const ask = get("ask");
  ask.disabled = state.busy || !state.total;
  if (state.busy) { if (running) ask.textContent = "Asking…"; return; }
  const next = !leftOut(state, plan).out.length && state.total ? "plan" : moreShelves(state, plan) ? "shelves" : state.exhausted ? "plan" : "ask";
  ask.dataset.next = next;
  ask.dataset.shelves = state.fix?.shelves ?? "";
  ask.textContent = { ask: "Ask the cooks", plan: "See the fridge plan", shelves: `Use ${state.fix?.shelves} shelves` }[next];
}

function captionText(state, plan, time) {
  const all = state.total;
  if (!all) return "Every dish is off. Turn one on below.";
  const { out, declined, silent } = leftOut(state, plan);
  if (!out.length) {
    if (!state.plan) return "The printed recipes already fit. Nobody has to bend.";
    const heatIs = plan.temps.length === 1 ? ` at ${degrees(plan.temps[0].temp_c, unit)}` : "";
    return `Everything fits${heatIs}. ${all === 1 ? "The dish is" : `All ${all} dishes are`} ready by ${time}.`;
  }
  if (!state.plan) return `Striped dishes do not fit. As printed, ${state.ready ? `only ${state.ready}` : "none"} of these ${all} dishes can be ready by ${time}.`;
  const names = out.length === 1 ? the(out[0].name) : `${word(out.length)} dishes`; // the glass names them, under "Left out"
  if (declined.length) return `No room yet for ${names}. You did not allow this page to ask ${list(declined.map(dish => dish.site), "or")}.`;
  const { fix } = state;
  if (!moreShelves(state, plan)) {
    if (silent.length) return `No room yet for ${names}. ${list(silent.map(dish => dish.site))} gave no usable answer.`;
    if (!state.exhausted) return `No room yet for ${names}. Ask the cooks to see if more recipes can move.`;
    return `No room for ${names}. No recipe site offered a setting that fits.`;
  }
  const more = fix.shelves === state.shelves + 1 ? `A ${{ 2: "second", 3: "third", 4: "fourth" }[fix.shelves]} shelf fits` : `${Word(fix.shelves)} shelves fit`;
  return `No room for ${names} on ${state.shelves} ${plural(state.shelves, "shelf", "shelves")}. ${more} ${fix.placed >= all ? `all ${word(all)}` : `${fix.placed} of ${all}`}.`;
}

function renderCaption(state, plan, time) {
  const node = get("caption");
  node.classList.toggle("is-running", running);
  if (caption) { node.replaceChildren(...caption); return; }
  if (state.busy) return; // nothing is decided yet, so keep the last words
  const text = captionText(state, plan, time);
  node.replaceChildren(...marked(text, state));
  // Someone with no spare shelf can still ask, as long as there is something left to ask.
  if (moreShelves(state, plan) && !state.exhausted) {
    const again = Object.assign(el("button", "caption-ask", "ask the cooks again"), { type: "button" });
    again.addEventListener("click", askTheCooks);
    const end = el("span", "caption-end"); // keeps the full stop on the button's line
    end.append(again, ".");
    node.append(" Or ", end);
  }
  if (finished) announce(`${text} ${answers ? `${Word(answers)} ${plural(answers, "answer is", "answers are")} listed below.` : ""}`.trim());
  else if (spokenText !== null && spokenText !== text) announce(text);
  finished = false;
  spokenText = text;
}

/** Say who answered. "No AI" is only claimed when no assistant sent a question. */
function renderAnswered(state) {
  const node = get("answered");
  const any = !state.busy && state.transcript.some(line => line.answer);
  node.hidden = !any;
  node.textContent = any ? `Answered by each recipe site’s own code, on its own address.${modelAsked ? "" : " No AI was used."}` : "";
}

function renderSwitches(state) {
  const root = get("switches");
  for (const dish of state.dishes) {
    let node = root.querySelector(`[data-dish="${CSS.escape(dish.id)}"]`);
    if (!node) {
      const input = Object.assign(document.createElement("input"), { type: "checkbox" });
      input.setAttribute("role", "switch");
      input.addEventListener("change", () => { const result = board.setDish({ dish: dish.id, on: input.checked }); if (!result.ok) say(result.reason); });
      node = el("li", "", el("label", "switch", input, el("span", "", el("span", "switch-name", theirs(dish.name)), " ", el("span", "switch-site"))));
      node.dataset.dish = dish.id;
      root.append(node);
    }
    const input = node.querySelector("input");
    input.checked = dish.on;
    input.disabled = state.busy;
    node.querySelector(".switch-site").replaceChildren(theirs(dish.site), dish.askable ? "" : ", no agent");
  }
  for (const node of [...root.children]) if (!state.dishes.some(dish => dish.id === node.dataset.dish)) node.remove();
}

/** What changed between the printed recipe and the plan, in words. */
function cost(printed, option, wait) {
  const parts = [];
  const heatBy = shownTemp(option.temp_c, unit) - shownTemp(printed.temp_c, unit), timeBy = option.minutes - printed.minutes;
  if (heatBy) parts.push(`${Math.abs(heatBy)} °${unit} ${heatBy < 0 ? "cooler" : "hotter"}`);
  if (timeBy) parts.push(`${Math.abs(timeBy)} min ${timeBy < 0 ? "shorter" : "longer"}`);
  if (wait) parts.push(`waits ${wait} min`);
  const text = parts.join(", ");
  return text ? text[0].toUpperCase() + text.slice(1) : "Nothing";
}

/** Count what really changed: the heat or time on one side, only the wait on the other. */
function gaveUp(state, plan) {
  const printed = id => state.dishes.find(dish => dish.id === id).printed;
  const heated = plan.placed.filter(entry => entry.option.temp_c !== printed(entry.id).temp_c).length;
  const timed = plan.placed.filter(entry => entry.option.temp_c === printed(entry.id).temp_c && entry.option.minutes !== printed(entry.id).minutes).length;
  const waits = plan.placed.filter(entry => !entry.option.printed).length - heated - timed;
  const lines = [
    heated && [heated, plural(heated, "cooks", "cook"), "cooler or hotter than printed"],
    timed && [timed, plural(timed, "cooks", "cook"), "for a different time"],
    waits > 0 && [waits, plural(waits, "cooks", "cook"), `as printed and ${plural(waits, "waits", "wait")} longer`],
    plan.left_out.length && [plan.left_out.length, plural(plan.left_out.length, "is", "are"), "left out"],
  ].filter(Boolean).map(([n, verb, rest], i) => `${n} ${i ? "" : `${plural(n, "dish", "dishes")} `}${verb} ${rest}.`);
  return lines.join(" ") || "Every dish cooks as printed.";
}

/** The last cell of a row: what its site said about the setting in use, or why there is none. */
function whyRow(state, dish, entry) {
  if (!state.plan) return dish.askable ? ["Not asked yet."] : ["Printed recipe only, nobody to ask."];
  if (entry && !entry.option.printed) {
    const [line, note] = inUse(dish, entry, unit);
    return [line, note ? " " : "", note ? theirs(note) : ""];
  }
  const start = entry ? "As printed. " : "";
  if (!dish.askable) return [`${start}This page has no agent to ask.`];
  if (dish.status === "silent") return [start, theirs(dish.silent_reason || "No usable answer.")];
  const offer = dish.offers.at(-1);
  if (offer) return [`${start}Its site also offered this: ${terms(offer, unit)}`];
  if (dish.status === "declined") return [`${start}You did not allow this page to ask `, theirs(dish.site), "."];
  return [dish.status === "asked" ? `${start}Its site has no other setting.` : entry ? "As printed. Did not need to be asked." : "Not asked yet."];
}

function renderGave(state, plan) {
  get("gave-lead").textContent = state.plan
    ? `${gaveUp(state, plan)} Every time and temperature here comes from the recipe’s own site.`
    : "Printed times only so far. Ask the cooks to see which recipes can move, and how far.";
  get("gave-list").replaceChildren(...state.dishes.filter(dish => dish.on).map(dish => {
    const entry = plan.placed.find(item => item.id === dish.id);
    const link = el("a", "", theirs(dish.site));
    Object.assign(link, { href: dish.page, target: "_blank", rel: "noopener" });
    return el("li", "gave-row",
      el("div", "", el("h3", "", theirs(dish.name)), el("p", "", link)),
      chip(dish.printed),
      Object.assign(el("span", "gave-arrow", "→"), { ariaHidden: "true" }),
      entry ? chip(entry.option) : el("span", "chip chip-none", state.plan ? "Left out" : "Does not fit"),
      el("p", "gave-cost", entry ? cost(dish.printed, entry.option, fromClock(state.serve) - entry.end) : state.plan ? "No room" : "No room yet"),
      el("p", "gave-says", ...whyRow(state, dish, entry)));
  }));
}

function renderFridge(state, plan, time) {
  get("fridge-for").textContent = `Dinner at ${time}, ${plan.placed.length} of ${state.total} dishes`;
  get("fridge-list").replaceChildren(...(plan.placed.length ? planSteps(state, unit) : []).map(line => el("li", "", el("time", "", line.clock), " ", el("span", "", ...marked(line.text, state)))));
  const out = plan.left_out.map(id => state.dishes.find(dish => dish.id === id).name);
  get("fridge-small").replaceChildren(...marked([
    out.length ? `Does not fit: ${list(out)}.` : "",
    plan.temps.length > 1 ? "The plan leaves 10 minutes to change temperature." : "",
    `Temperatures are in °${unit}. Shelf 1 is the top one. Check each dish by its own recipe.`,
  ].filter(Boolean).join(" "), state));
  const day = plan.placed.length ? calendarDate(state) : null;
  get("ics").disabled = get("print").disabled = !plan.placed.length;
  get("ics-date").textContent = day ? `Calendar file for ${day.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}` : "";
}

/** The log is drawn from its own entries only, never by matching names or texts. */
function renderLog(state) {
  const byAssistant = state.left_page.some(entry => entry.kind === "assistant");
  get("left-lead").textContent = state.left_page.length
    ? `Every question sent to the recipe sites, and what came back. The page also loaded each site’s public agent files.${byAssistant ? "" : " Your dinner time and the other dishes were not in any of them."}${unit === "F" ? " Questions go out in °C." : ""}`
    : "Every question sent to a recipe site will be listed here, with what came back.";
  if (!state.left_page.length) { get("log").replaceChildren(el("li", "log-none", "Nothing yet. No recipe site has been contacted.")); return; }
  get("log").replaceChildren(...state.left_page.map(entry => el("li", `log-${entry.kind}`,
    el("time", "", new Date(entry.time).toLocaleTimeString("en-GB")), " ",
    el("span", "log-to", theirs(entry.site), " ", el("small", "", entry.origin)), " ",
    el("span", "log-what", theirs(entry.text)), " ",
    entry.back ? el("span", "log-back", theirs(entry.back)) : null)));
}

/* ---- asking: each question and answer gets about 1.1 seconds on screen ---- */

/** Show a site's own words on its block. */
function reply(id, says) { view.replies.set(id, says); view.asking = null; }

board.on_event = async event => {
  const state = board.state();
  const dish = state.dishes.find(item => item.id === event.id);
  if (event.type === "question") {
    hush();
    if (!running) {
      running = true;
      answers = 0;
      view.replies.clear();
      const sites = state.dishes.filter(item => item.on && item.allowed).length;
      announce(pressed ? `Asking ${sites} recipe ${plural(sites, "site")}.` : "Asking a recipe site.");
    }
    if (!pressed) modelAsked = true;
    view.asking = { id: event.id, question: event.question };
    caption = [el("b", "", "Asking ", theirs(dish.site), ":"), ` can ${the(dish.name)} bake at ${degrees(event.question.temp_c, unit)}${event.question.rest_min ? ` and wait ${event.question.rest_min} minutes` : ""}?`];
    render();
    await sleep(400);
  } else if (event.type === "answer") {
    answers += 1;
    reply(event.id, event.answer.says);
    const [line, note] = splitNote(event.answer.says);
    const { temp_c } = event.answer.offer;
    caption = [el("b", "", theirs(dish.site), ":"), " ", theirs(line), note ? el("span", "caption-note", " ", theirs(note)) : "", unit === "F" ? ` (${degrees(temp_c)} is ${degrees(temp_c, "F")}.)` : ""];
    render();
    await sleep(700);
  } else if (event.type === "silent") {
    view.asking = null;
    caption = [el("b", "", theirs(dish.site), ":"), " no usable answer. This dish stays as printed."];
    render();
    await sleep(700);
  }
};
board.addEventListener("change", () => {
  if (board.busy) {
    // The answer has arrived but its event has not: let the block move and speak at once.
    const last = board.transcript.at(-1);
    if (view.asking && last?.id === view.asking.id && last.answer && last.question.temp_c === view.asking.question.temp_c && last.question.rest_min === view.asking.question.rest_min) reply(last.id, last.answer.says);
  } else {
    hush(); // whatever the caption said, it is about an older board
    finished = running;
    running = false;
    view.asking = null;
    view.replies.clear();
    if (!board.transcript.length) modelAsked = false;
  }
  render();
});

async function askTheCooks(event) {
  const byKeyboard = event.detail === 0;
  hush();
  pressed = true;
  const result = await board.askAll();
  pressed = false;
  if (!result.ok) say(result.reason);
  if (byKeyboard) get("ask").focus({ preventScroll: true }); // the buttons were off while the cooks answered
}
get("ask").addEventListener("click", event => {
  const { next, shelves } = get("ask").dataset;
  if (next === "ask") { askTheCooks(event); return; }
  if (next === "shelves") { const result = board.setDinner({ shelves: Number(shelves) }); if (!result.ok) say(result.reason); return; }
  get("fridge-title").focus({ preventScroll: true });
  get("fridge-note").scrollIntoView({ behavior: calm.matches ? "auto" : "smooth", block: "center" });
});
get("again").addEventListener("click", () => { hush(); board.startOver(); view.shudder(); });

/* ---- settings ---- */

// A time is typed one part at a time, so nothing is corrected while the field has focus.
const clock = get("serve");
function readClock(finished) {
  clearTimeout(readClock.timer);
  const minutes = fromClock(clock.value);
  const serve = minutes === null ? null : toClock(Math.min(1435, Math.round(minutes / 5) * 5));
  const result = serve === null ? { ok: false, reason: "Type a time such as 07:00 PM." }
    : serve === board.state().serve ? { ok: true } : board.setDinner({ serve });
  if (!finished) return;
  clock.value = board.state().serve;
  if (!result.ok) say(result.reason);
}
clock.addEventListener("input", () => { clearTimeout(readClock.timer); readClock.timer = setTimeout(readClock, 800, false); });
clock.addEventListener("keydown", event => { if (event.key === "Enter") readClock(true); });
clock.addEventListener("blur", () => readClock(true));

for (const button of document.querySelectorAll("[data-nudge]")) button.addEventListener("click", () => moveDinner(Number(button.dataset.nudge)));
get("shelves").addEventListener("change", event => { const result = board.setDinner({ shelves: Number(event.target.value) }); if (!result.ok) say(result.reason); });
get("units").addEventListener("change", event => {
  unit = event.target.value === "F" ? "F" : "C";
  try { localStorage.setItem("one-oven-unit", unit); } catch { /* not remembered, still shown */ }
  spokenText = null; // the same facts in another unit are not news
  render();
});
get("print").addEventListener("click", () => window.print());
get("ics").addEventListener("click", () => downloadIcs(board.state(), unit));
get("add-form").addEventListener("submit", async event => {
  event.preventDefault();
  const note = get("add-note");
  note.textContent = "Waiting for your answer…";
  const result = await board.addSite(get("add-url").value);
  const make = Object.assign(el("a", "", "give it an agent"), { href: "publish.html" });
  note.replaceChildren(...(result.ok ? ["Added ", theirs(result.name), " from ", theirs(result.site), "."]
    : /no recipe agent|agent manifest|not be reached/.test(result.reason) ? [`${result.reason} If the page is yours, `, make, "."] : [result.reason]));
  if (result.ok) get("add-url").value = "";
});

function moveDinner(by) {
  const result = board.setDinner({ serve: toClock(Math.max(0, Math.min(1435, board.serve + by))) });
  if (!result.ok) say(result.reason);
}
const dinner = get("dinner");
dinner.addEventListener("keydown", event => {
  const step = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -30, PageUp: 30 }[event.key];
  if (step) { event.preventDefault(); moveDinner(step); }
});
dinner.addEventListener("pointerdown", event => {
  if (board.busy) return;
  const box = view.plot.getBoundingClientRect();
  const upright = view.upright();
  const perMinute = (upright ? box.height : box.width) / (view.win.to - view.win.from);
  const start = upright ? event.clientY : event.clientX;
  const from = board.serve;
  dinner.setPointerCapture(event.pointerId);
  view.frozen = view.win;
  view.plot.classList.add("is-dragging");
  const move = moved => {
    const by = Math.round(((upright ? moved.clientY : moved.clientX) - start) / perMinute / 5) * 5;
    const serve = Math.max(360, Math.min(1435, from + by));
    if (serve !== board.serve) board.setDinner({ serve: toClock(serve) });
  };
  const stop = () => {
    dinner.removeEventListener("pointermove", move);
    view.frozen = null;
    view.plot.classList.remove("is-dragging");
    render();
  };
  dinner.addEventListener("pointermove", move);
  dinner.addEventListener("lostpointercapture", stop, { once: true });
});

// The build fills in the address of the source code. Without one there is nothing to link to.
for (const link of document.querySelectorAll("a[data-repo]")) link.hidden = !link.getAttribute("href").startsWith("https://");
drawTeam(get("team")).catch(() => {}); // the map is extra: the page works without it

try {
  const response = await fetch("partners.json");
  if (!response.ok) throw new Error(`status ${response.status}`);
  board.load(await response.json());
  setTimeout(() => view.shudder(), 700);
} catch (error) {
  get("caption").textContent = `The dishes could not load (${error.message}). Reload the page.`;
}
