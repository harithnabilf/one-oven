// Wires the page to the board. Everything here works without a model or a key.
import { board, DEFAULTS, fromClock, toClock } from "./board.js";
import { OvenView, heat, face, spoken } from "./oven-view.js";
import { downloadIcs, fridgeLines } from "./print.js";

const get = id => document.getElementById(id);
const view = new OvenView(document);
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const sleep = ms => new Promise(resolve => setTimeout(resolve, calm.matches ? 0 : ms));
const el = (tag, className, ...children) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter(child => child !== null && child !== undefined));
  return node;
};

let caption = null; // what the caption says while the cooks answer
let shown = null; // last counter value

const chip = option => {
  const { color, ink } = heat(option.temp_c);
  const node = el("span", "chip", el("b", "", `${option.temp_c}°`), ` ${option.minutes} min`);
  node.style.setProperty("--heat", color);
  node.style.setProperty("--on", ink);
  return node;
};
const list = words => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")}, and ${words.at(-1)}`); // names hold "and", so keep the comma
const nameOf = (state, id) => state.dishes.find(dish => dish.id === id)?.name;

function render() {
  const state = board.state();
  const plan = state.plan || state.before;
  view.render(state);
  const time = face(fromClock(state.serve));
  const ready = get("ready");
  ready.textContent = state.ready;
  get("total").textContent = state.total;
  get("count-by").textContent = `ready by ${time}`;
  if (shown !== null && state.ready > shown && !calm.matches) {
    ready.classList.remove("is-up"); void ready.offsetWidth; ready.classList.add("is-up");
  }
  shown = state.ready;

  if (document.activeElement !== get("serve") || state.serve !== get("serve").value) get("serve").value = state.serve;
  for (const input of document.querySelectorAll("[name=shelves]")) { input.checked = Number(input.value) === state.shelves; input.disabled = state.busy; }
  document.querySelector(".knob").style.setProperty("--shelf", state.shelves - 1);
  for (const node of document.querySelectorAll(".nudge, #again, #serve")) node.disabled = state.busy;

  const done = state.total > 0 && plan.left_out.length === 0;
  const ask = get("ask");
  ask.disabled = state.busy || !state.total;
  ask.dataset.next = done && state.plan ? "plan" : "ask";
  ask.textContent = state.busy ? "Asking…" : done && state.plan ? "See the plan" : "Ask the cooks";

  const touched = state.plan || state.serve !== toClock(DEFAULTS.serve) || state.shelves !== DEFAULTS.shelves || state.dishes.some(dish => !dish.on);
  get("again").classList.toggle("is-idle", !touched);

  renderCaption(state, plan, time);
  renderSwitches(state);
  renderGave(state, plan);
  renderFridge(state, plan, time);
  renderLog(state);
}

function renderCaption(state, plan, time) {
  const node = get("caption");
  if (caption) { node.replaceChildren(...caption); return; }
  const out = plan.left_out.map(id => nameOf(state, id));
  if (!state.total) node.textContent = "Every dish is off. Turn one on below.";
  else if (!out.length) node.textContent = state.plan ? `Everything fits. ${state.total === 1 ? "The dish is" : `All ${state.total} dishes are`} ready by ${time}.` : `The printed recipes already fit. Nobody has to bend.`;
  else if (!state.plan) node.textContent = `Every recipe assumes it has the oven to itself. As printed, ${out.length} of these ${state.total} dishes cannot be ready by ${time}.`;
  else if (!state.exhausted) node.textContent = `No room yet for ${list(out)}. Ask the cooks again to see if more recipes can move.`;
  else node.textContent = `Still no room for ${list(out)}. ${state.shelves < 4 ? "Try another shelf, or turn one dish off." : "Try turning one dish off."}`;
}

function renderSwitches(state) {
  const root = get("switches");
  for (const dish of state.dishes) {
    let node = root.querySelector(`[data-dish="${CSS.escape(dish.id)}"]`);
    if (!node) {
      const input = Object.assign(document.createElement("input"), { type: "checkbox" });
      input.setAttribute("role", "switch");
      input.addEventListener("change", () => { const result = board.setDish({ dish: dish.id, on: input.checked }); if (!result.ok) say(result.reason); });
      node = el("li", "", el("label", "switch", input, el("span", "", el("span", "switch-name", dish.name), el("span", "switch-site"))));
      node.dataset.dish = dish.id;
      root.append(node);
    }
    const input = node.querySelector("input");
    input.checked = dish.on;
    input.disabled = state.busy;
    node.querySelector(".switch-site").textContent = dish.askable ? dish.site : `${dish.site}, no agent`;
  }
  for (const node of [...root.children]) if (!state.dishes.some(dish => dish.id === node.dataset.dish)) node.remove();
}

/** What changed between the printed recipe and the plan, in words. */
function cost(printed, option, wait) {
  const parts = [];
  const heatBy = option.temp_c - printed.temp_c, timeBy = option.minutes - printed.minutes;
  if (heatBy) parts.push(`${Math.abs(heatBy)}° ${heatBy < 0 ? "cooler" : "hotter"}`);
  if (timeBy) parts.push(`${Math.abs(timeBy)} min ${timeBy < 0 ? "shorter" : "longer"}`);
  if (wait) parts.push(`waits ${wait} min`);
  const text = parts.join(", ");
  return text ? text[0].toUpperCase() + text.slice(1) : "Nothing";
}

function renderGave(state, plan) {
  const moved = plan.placed.filter(entry => !entry.option.printed).length;
  get("gave-lead").textContent = state.plan
    ? `${moved === 1 ? "One dish cooks" : `${moved || "No"} dishes cook`} a different way from the printed recipe. Every time and temperature here was declared by the recipe’s own site.`
    : "Printed times only so far. Ask the cooks to see which recipes can move, and how far.";
  get("gave-list").replaceChildren(...state.dishes.filter(dish => dish.on).map(dish => {
    const entry = plan.placed.find(item => item.id === dish.id);
    const said = entry ? spoken(state, entry) : state.transcript.findLast(line => line.id === dish.id);
    const link = Object.assign(document.createElement("a"), { href: dish.page, textContent: dish.site, target: "_blank", rel: "noopener" });
    const words = said ? `“${said.answer.says}”`
      : !dish.askable ? "Printed recipe only, nobody to ask."
      : dish.status === "silent" ? `No reply. ${dish.silent_reason || ""}`
      : state.plan ? "Did not need to be asked." : "Not asked yet.";
    return el("li", "gave-row",
      el("div", "", el("h3", "", dish.name), el("p", "", link)),
      chip(dish.printed),
      Object.assign(el("span", "gave-arrow", "→"), { ariaHidden: "true" }),
      entry ? chip(entry.option) : el("span", "chip chip-none", "No room yet"),
      el("p", "gave-cost", entry ? cost(dish.printed, entry.option, fromClock(state.serve) - entry.end) : "Left out"),
      el("p", "gave-says", words));
  }));
}

function renderFridge(state, plan, time) {
  get("fridge-for").textContent = `Dinner at ${time}, ${plan.placed.length} of ${state.total} dishes`;
  get("fridge-list").replaceChildren(...(plan.placed.length ? fridgeLines(state) : []).map(line => el("li", "", el("time", "", line.clock), el("span", "", line.text))));
  const out = plan.left_out.map(id => nameOf(state, id));
  get("fridge-small").textContent = [
    out.length ? `Does not fit: ${list(out)}.` : "",
    plan.temps.length > 1 ? "The plan leaves 10 minutes to change temperature." : "",
    "Shelf 1 is the top one. Check each dish by its own recipe.",
  ].filter(Boolean).join(" ");
}

function renderLog(state) {
  const sites = new Set(state.left_page.map(entry => entry.to));
  get("left-lead").textContent = sites.size
    ? `Messages to ${sites.size === 1 ? "one site" : `${sites.size} sites`}, exactly as sent, and what came back. Your dinner time and the other dishes were not in any of them.`
    : "Every message to a recipe site is listed here, exactly as sent.";
  if (!state.left_page.length) { get("log").replaceChildren(el("li", "log-none", "Nothing yet. No recipe site has been contacted.")); return; }
  const answers = new Map();
  for (const line of state.transcript) answers.set(`${line.site}|can_it_bend ${JSON.stringify(line.question)}`, line);
  get("log").replaceChildren(...state.left_page.map(entry => {
    const line = answers.get(`${entry.site}|${entry.sent}`);
    return el("li", "",
      el("time", "", new Date(entry.at).toLocaleTimeString("en-GB")),
      el("span", "log-to", entry.to),
      el("span", "log-what", entry.sent),
      line ? el("span", "log-back", `${line.answer.answer}: ${line.answer.offer.temp_c}° for ${line.answer.offer.minutes} min, waits up to ${line.answer.offer.rest_max_min}`) : null);
  }));
}

const say = text => { caption = [text]; render(); clearTimeout(say.timer); say.timer = setTimeout(() => { say.timer = 0; caption = null; render(); }, 6000); };

// Each question and answer gets about 1.1 seconds on screen.
board.on_event = async event => {
  const state = board.state();
  const dish = state.dishes.find(item => item.id === event.id);
  if (event.type === "question") {
    clearTimeout(say.timer);
    say.timer = 0;
    view.asking = { id: event.id, question: event.question };
    caption = [el("b", "", `Asking ${dish.site}: `), `can the ${dish.name.toLowerCase()} do ${event.question.temp_c}°${event.question.rest_min ? ` and wait ${event.question.rest_min} minutes` : ""}?`];
    render();
    await sleep(400);
  } else if (event.type === "answer" || event.type === "silent") {
    view.asking = null;
    caption = [el("b", "", `${dish.site}: `), event.type === "answer" ? event.answer.says : "no reply. This dish stays as printed."];
    render();
    await sleep(700);
  } else if (event.type === "done") {
    view.asking = null;
    caption = null;
    render();
  }
};
board.addEventListener("change", () => {
  // The answer has arrived but its event has not: let the block move and speak at once.
  if (view.asking && board.transcript.at(-1)?.id === view.asking.id && board.transcript.at(-1).question.temp_c === view.asking.question.temp_c) view.asking = null;
  if (!board.busy) { view.asking = null; if (!say.timer) caption = null; }
  render();
});

get("ask").addEventListener("click", async event => {
  const byKeyboard = event.detail === 0;
  if (get("ask").dataset.next === "plan") { get("fridge-title").scrollIntoView({ behavior: calm.matches ? "auto" : "smooth", block: "center" }); return; }
  caption = null;
  const result = await board.askAll();
  caption = null;
  if (result.ok) render(); else say(result.reason);
  if (byKeyboard) get("ask").focus({ preventScroll: true }); // it was disabled while the cooks answered
});
get("again").addEventListener("click", () => { clearTimeout(say.timer); say.timer = 0; caption = null; board.startOver(); view.shudder(); });
get("serve").addEventListener("change", event => {
  const minutes = fromClock(event.target.value);
  const result = minutes === null ? { ok: false, reason: "Type a time such as 19:00." } : board.setDinner({ serve: toClock(Math.round(minutes / 5) * 5) });
  if (!result.ok) say(result.reason);
});
for (const button of document.querySelectorAll("[data-nudge]")) button.addEventListener("click", () => moveDinner(Number(button.dataset.nudge)));
get("shelves").addEventListener("change", event => { const result = board.setDinner({ shelves: Number(event.target.value) }); if (!result.ok) say(result.reason); });
get("print").addEventListener("click", () => window.print());
get("ics").addEventListener("click", () => downloadIcs(board.state()));
get("add-form").addEventListener("submit", async event => {
  event.preventDefault();
  const note = get("add-note");
  note.textContent = "Waiting for your answer…";
  const result = await board.addSite(get("add-url").value);
  note.textContent = result.ok ? `Added ${result.name} from ${result.site}.` : result.reason;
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

try {
  const response = await fetch("partners.json");
  if (!response.ok) throw new Error(`status ${response.status}`);
  board.load(await response.json());
  setTimeout(() => view.shudder(), 700);
} catch (error) {
  get("caption").textContent = `The dishes could not load (${error.message}). Reload the page.`;
}
