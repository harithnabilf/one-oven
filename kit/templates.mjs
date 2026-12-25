// The fixed files kit/site.mjs puts into every recipe site. Browser-safe.
//
// ACTION_BRIDGE_HTML is copied unchanged from the agentify-website skill (Apache-2.0,
// cognizant-ai-labs/agentic-web, commit 2775370), because build_network.mjs checks it
// byte for byte. The assistant rules in AGENT_CSS and the outline of SITE_JS come from
// the same skill's templates.

/** bridge/action-bridge.html: the hidden page other agent sites load. */
export const ACTION_BRIDGE_HTML = `<!doctype html>
<!--
  Action bridge, copied here by build_network.mjs. Do not edit it.
  Other agent sites load this page in a hidden frame before they run this site's network.
  It reads agent-manifest.json in this folder. That manifest names bridge-actions.js when
  this folder has it, and the page then shares the actions it registers with the callers
  they list. Otherwise it shares no actions and loads none of the site's own code.
  Do not block framing for this folder.
-->
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="robots" content="noindex">
    <title>Action bridge</title>
    <script type="module" src="../runtime/action-bridge.js"></script>
  </head>
  <body></body>
</html>
`;

/** recipe-actions.js: the two reads, shared by the page, its agent and the bridge. */
export const RECIPE_ACTIONS_JS = `// The two things this recipe can answer. The page's own form, the assistant on this page
// and agents on other sites all run these same functions.
import { canItBend, printedOf } from "./kit/flex.mjs";
import { RECIPE } from "./recipe-data.js";

/** The recipe as printed: temperature, time, ingredients, steps and notes. */
export function getRecipe() {
  return {
    ...printedOf(RECIPE.flex),
    makes: RECIPE.makes,
    tools: [...RECIPE.tools],
    ingredients: [...RECIPE.ingredients],
    steps: [...RECIPE.steps],
    notes: [...RECIPE.notes],
  };
}

/** Ask whether the dish can bake at temp_c and then wait rest_min minutes. */
export function canThisBend({ temp_c, rest_min }) {
  return canItBend(RECIPE.flex, { temp_c, rest_min });
}

/**
 * Describe both reads for the runtime.
 *
 * With shared true they also answer other sites, through the action bridge. Both return
 * only what this public page already shows, so any site may call them.
 */
export function recipeActions({ shared = false } = {}) {
  const policy = shared ? { availability: "bridge", callerOrigins: ["*"] } : {};
  return [
    {
      name: "get_recipe",
      description: "Read the recipe as printed: name, site, link, temperature, baking time, longest wait, tin, ingredients, steps and the author's notes on swaps and preparing ahead. Changes nothing.",
      effect: "read",
      ...policy,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: getRecipe,
    },
    {
      name: "can_it_bend",
      description: "Ask if the dish can bake at another temperature and then wait before it is served. Answers yes, counter (another setting the recipe allows) or no, with the setting to use and one line from the recipe. It only offers settings the recipe declares. Changes nothing.",
      effect: "read",
      ...policy,
      inputSchema: {
        type: "object",
        properties: {
          temp_c: { type: "integer", minimum: 100, maximum: 260, description: "Oven temperature in Celsius." },
          rest_min: { type: "integer", minimum: 0, maximum: 180, description: "Minutes the dish must wait between the oven and the table. Use 0 for no wait." },
        },
        required: ["temp_c", "rest_min"],
        additionalProperties: false,
      },
      execute: canThisBend,
    },
  ];
}
`;

/** site-actions.js: what the assistant on this page can call. */
export const SITE_ACTIONS_JS = `// Registers this page's actions with the agent runtime. agent-manifest.json loads this file.
import { recipeActions } from "./recipe-actions.js";

export function registerActions(actions) {
  for (const action of recipeActions()) actions.register(action);
}
`;

/** bridge/bridge-actions.js: what agents on other sites can call. */
export const BRIDGE_ACTIONS_JS = `// The reads this recipe shares with agents on other sites. They run in a hidden frame on
// this site's origin and return only what the public page shows.
import { recipeActions } from "../recipe-actions.js";

export function registerActions(actions) {
  for (const action of recipeActions({ shared: true })) actions.register(action);
}
`;

/** ask-recipe.js: the form that works with no key. */
export const ASK_RECIPE_JS = `// The "Ask this recipe" form. It runs can_it_bend on this page: no key, no network.
import { canThisBend } from "./recipe-actions.js";

const form = document.querySelector("#ask-recipe-form");
const answerBox = document.querySelector("#ask-recipe-answer");

/** Read a number field, or return null after telling the visitor what is wrong. */
function readField(name, label) {
  const field = form.elements[name];
  const value = Number(field.value);
  const ok = field.value.trim() !== "" && Number.isInteger(value)
    && value >= Number(field.min) && value <= Number(field.max);
  field.setAttribute("aria-invalid", String(!ok));
  if (!ok) {
    show("error", \`\${label} needs a whole number from \${field.min} to \${field.max}.\`);
    field.focus();
    return null;
  }
  return value;
}

/** Show the recipe's line and the setting it offers. */
function show(kind, line, offer) {
  answerBox.dataset.kind = kind;
  const says = document.createElement("p");
  says.className = "ask-recipe-says";
  says.textContent = line;
  answerBox.replaceChildren(says);
  if (offer) {
    const setting = document.createElement("p");
    setting.className = "ask-recipe-offer";
    setting.textContent = \`Set it to \${offer.temp_c} °C for \${offer.minutes} minutes. It can wait up to \${offer.rest_max_min} minutes.\`;
    answerBox.append(setting);
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const temp_c = readField("temp_c", "The oven temperature");
  if (temp_c === null) return;
  const rest_min = readField("rest_min", "The wait");
  if (rest_min === null) return;
  const result = canThisBend({ temp_c, rest_min });
  show(result.answer, result.says, result.offer);
});

// "Use" buttons copy a declared setting into the form.
for (const button of document.querySelectorAll("[data-ask-temp]")) {
  button.addEventListener("click", () => {
    form.elements.temp_c.value = button.dataset.askTemp;
    form.elements.rest_min.value = button.dataset.askRest;
    form.requestSubmit();
  });
}
`;

/** site.js: mounts the official runtime. {{GREETING}} is a JSON string. */
export const SITE_JS = `// Mounts the assistant for free-text questions. The rest of the page works without it.
// The runtime starts when the visitor opens the panel, so a reader who only wants the
// recipe downloads none of it.

const GREETING = {{GREETING}};
const status = document.querySelector("#assistant-status");
const panel = document.querySelector("#assistant-panel");
let started = null;

/** True when the chat needs the visitor's own key before it can answer. */
function needsKey(engine) {
  return !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
}

/** Boot the runtime from this folder. Returns the engine, or null when it cannot load. */
async function start() {
  const base = new URL("./", import.meta.url).href;
  status.textContent = "Loading the assistant.";
  try {
    const { boot } = await import("./runtime/index.js");
    const booted = await boot("#agent-app", {
      originUrl: base,
      sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", base).href,
    });
    if (needsKey(booted.engine)) {
      status.textContent = "The assistant needs your AI provider key. Add it in AI model settings below. The form above needs no key.";
    } else {
      status.textContent = "The assistant is ready.";
      const first = document.querySelector("#ns-msgs .ns-msg.bot");
      if (first) first.textContent = GREETING;
    }
    return booted.engine;
  } catch (error) {
    status.textContent = "The assistant could not load. The recipe and the form above still work.";
    console.error("Assistant startup failed", error);
    return null;
  }
}

/** Start once, the first time the panel is open. */
function startWhenOpen() {
  if (panel.open && started === null) started = start();
}

panel.addEventListener("toggle", startWhenOpen);
// "Connect with Otari" and "Connect with OpenRouter" come back here with a code in the
// address, and the runtime has to be running to finish that sign-in.
const query = new URLSearchParams(location.search);
if (location.hash === "#assistant" || query.has("code") || query.has("error")) panel.open = true;
startWhenOpen();
`;

/** recipe-agent.css: the form and the assistant. Colours come from the site's theme. */
export const AGENT_CSS = `/* The "Ask this recipe" form and the assistant. Colours come from the theme. */
.ask-recipe, .assistant {
{{VARS}}
  box-sizing: border-box;
  margin: 32px 0 0;
  color: var(--ra-ink);
}
.ask-recipe *, .assistant * { box-sizing: border-box; }
.ask-recipe {
  background: var(--ra-panel);
  border: 2px solid var(--ra-primary);
  border-radius: var(--ra-radius);
  padding: 24px;
}
.ask-recipe h2, .assistant h2 { margin: 0 0 8px; }
.ask-recipe p, .assistant > p, #assistant-panel > p { margin: 0 0 12px; max-width: 62ch; }
#ask-recipe-form { display: flex; flex-wrap: wrap; gap: 16px; align-items: end; margin: 16px 0; }
#ask-recipe-form label { display: grid; gap: 4px; font-weight: 600; }
#ask-recipe-form input {
  width: 8.5em; padding: 10px 12px; font: inherit; font-weight: 400;
  color: var(--ra-ink); background: #fff; border: 1px solid var(--ra-muted); border-radius: 6px;
}
#ask-recipe-form input[aria-invalid="true"] { border: 2px solid #a51616; }
.ask-recipe button {
  padding: 11px 18px; font: inherit; font-weight: 700; cursor: pointer;
  color: #fff; background: var(--ra-primary); border: 0; border-radius: 6px;
}
.ask-recipe button:hover { filter: brightness(1.12); }
.ask-recipe :focus-visible, #assistant-panel > summary:focus-visible { outline: 3px solid var(--ra-ink); outline-offset: 2px; }
#ask-recipe-answer { display: block; }
#ask-recipe-answer:not(:empty) {
  padding: 14px 16px; background: #fff; border-left: 6px solid var(--ra-primary); border-radius: 4px;
}
#ask-recipe-answer[data-kind="no"], #ask-recipe-answer[data-kind="error"] { border-left-color: #a51616; }
#ask-recipe-answer p { margin: 0; }
#ask-recipe-answer .ask-recipe-says { font-size: 1.2em; font-weight: 700; line-height: 1.4; }
#ask-recipe-answer .ask-recipe-offer { margin-top: 6px; font-variant-numeric: tabular-nums; }
.ask-recipe-settings { width: 100%; max-width: 640px; margin-top: 20px; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.ask-recipe-settings caption { text-align: left; font-weight: 700; padding-bottom: 6px; }
.ask-recipe-settings thead :is(th, td) { padding-top: 0; font-size: .85em; font-weight: 400; color: var(--ra-muted); border: 0; }
.ask-recipe-settings th, .ask-recipe-settings td { text-align: left; padding: 8px 10px 8px 0; border-top: 1px solid var(--ra-border); }
.ask-recipe-settings button {
  padding: 6px 12px; color: var(--ra-primary); background: transparent; border: 1px solid var(--ra-primary);
}
.ask-recipe-note { font-size: .9em; color: var(--ra-muted); }

#assistant-panel { border: 1px solid var(--ra-border); border-radius: var(--ra-radius); padding: 14px 18px; background: var(--ra-panel); }
#assistant-panel > summary { cursor: pointer; font-size: 1.05em; font-weight: 700; }
#assistant-panel[open] > summary { margin-bottom: 12px; }
.assistant-note { font-size: .9em; }

/* The runtime reads these for its chat, settings and agent panels. */
#agent-app {
  --ns-font: var(--ra-font);
  --ns-bg: #ffffff;
  --ns-fg: var(--ra-ink);
  --ns-primary: var(--ra-primary);
  --ns-accent: var(--ra-primary);
  --ns-border: var(--ra-border);
  --ns-panelbg: #ffffff;
  --ns-msgbg: var(--ra-paper);
  --ns-muted: var(--ra-muted);
}

.assistant-panels {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 240px;
  gap: 16px;
  margin-top: 16px;
}

/* Set the height once the runtime has mounted the chat, so a failed load leaves no
   empty box. */
#agent-app.ns-composed-app [data-ns-slot="chat"] { height: 520px; }
/* The runtime gives the chat no background of its own. Keep --ns-msgbg different from
   --ns-bg, or bot replies lose their bubble. */
#agent-app .ns-chat { background: var(--ns-bg); }

/* Site-wide form rules often stretch the runtime's own controls. Undo them here. */
#agent-app input[type="checkbox"],
#agent-app input[type="radio"] { width: auto; }
#agent-app .ns-header { flex-wrap: wrap; }
/* Site label rules add margins and bold text, and the inputs inside the labels inherit
   the weight. */
#agent-app .ns-settings-body label { margin: 4px 0; font-weight: 400; }
/* Chat forms label radio groups with a legend, so site legend fonts would reach them. */
#agent-app .ns-w-label { font-family: inherit; }
/* Site label rules add margins to chat form fields and make their options bold. */
#agent-app .ns-widget label { margin: 0; }
#agent-app .ns-w-radio label,
#agent-app .ns-w-multi label,
#agent-app .ns-w-toggle { font-weight: 400; }
/* The runtime sizes radio and multi-choice options but not the checkbox label. */
#agent-app .ns-w-toggle { font-size: 13px; }
/* The runtime spaces its buttons with gap. A site's button margin pushes Send below the input. */
#agent-app button { margin: 0; }
/* Chat choices are buttons with a light background. A site's button color can hide their
   titles. */
#agent-app .ns-w-choice { color: var(--ns-fg); }
/* A site's button:hover background also reaches the runtime's plain buttons, behind
   their dark text. Keep the runtime's own backgrounds. */
#agent-app .ns-devtoggle:not(.on):hover,
#agent-app .ns-modal-close:hover { background: transparent; }
#agent-app .ns-w-choice:disabled:hover { background: #fafbfc; }
/* Long links in a reply would run out of the bubble on a phone. "anywhere" would also
   let the consent card's buttons shrink and split their labels. */
#agent-app .ns-msg { overflow-wrap: break-word; }

@media (max-width: 760px) {
  .assistant-panels { grid-template-columns: 1fr; }
}
@media (max-width: 480px) {
  .ask-recipe { padding: 18px 16px; }
  #assistant-panel { padding: 12px; }
}
`;
