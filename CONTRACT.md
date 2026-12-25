# One Oven: build contract (internal, for the parallel builders)

**One line.** You are cooking dishes from five different recipe sites and you have one oven. Each recipe's own site answers how far its dish can bend, and the page fits them all in before dinner.

**Rules of truth.** Recipes and recipe sites are original samples made for this demo (say so on the pages). Never say a range was kitchen-tested. Never compute a temperature or time a recipe site did not declare: the solver only picks from declared options. No poultry, meat, rice-holding, allergen or safety claims. "Recipe Flex" is a proposed format, not a standard. Works with no key; the model only handles free text.

ES modules, zero npm runtime dependencies, Node 22, browser-safe `kit/*.mjs` (no Node imports) except `kit/cli.mjs`. Small documented functions. 2-space indent. No frameworks.

## Layout and owners

| Path | Owner |
| --- | --- |
| `kit/flex.mjs`, `kit/solve.mjs`, `kit/ask.mjs`, `tests/kit-core.test.mjs`, `scripts/evaluate.mjs` | CORE |
| `kit/site.mjs`, `kit/zip.mjs`, `kit/cli.mjs`, `kit/README.md`, `blogs/**`, `scripts/build.mjs`, `scripts/serve.mjs`, `sites.config.json`, `package.json`, `tests/kit-site.test.mjs` | SITES |
| `sites/oven/index.html`, `sites/oven/styles.css`, `sites/oven/js/{app,board,oven-view,partners,print}.js`, `sites/oven/fonts/` | BOARD |
| `sites/oven/one_oven.hocon`, `agent-manifest.json`, `links.json`, `site-actions.js`, `site.js`, `bridge/bridge-actions.js`, `assistant.css`, `tests/oven-agent.test.mjs`, `scripts/conformance.mjs` | AGENT |
| `sites/oven/publish.html`, `sites/oven/publish.css`, `sites/oven/js/publish.js` | PUBLISH |
| `vendor/agentify-website/` (official runtime + scripts, Apache-2.0, commit 2775370b561495317472a1edaf879d1dbf28f353) | nobody edits |

## Build output (`dist/`, not committed)

`node scripts/build.mjs [--live SUBDOMAIN]` writes one static folder per origin: `dist/oven/` and `dist/<blog-id>/`. Each has the source files, a copy of `vendor/agentify-website/runtime` at `runtime/`, the built network files (via `vendor/agentify-website/scripts/build_network.mjs`) and a Cloudflare/Netlify `_headers` file. `dist/oven/kit/` is a copy of `kit/*.mjs`. `{{TOKENS}}` in text files are replaced: `{{ORIGIN_OVEN}}`, `{{ORIGIN_<BLOG_ID_UPPER_UNDERSCORE>}}` (e.g. `{{ORIGIN_ALLIUM_HOUSE}}`), no trailing slash. Build also writes `dist/oven/partners.json` and `dist/oven/runtime-files.json` (array of runtime relative paths, for the publish page's ZIP).

Local origins (`npm start` = build + serve all, prints the oven URL): oven `http://127.0.0.1:8080`, blogs `http://localhost:8081` to `8085`, CORS `*` on public agent files, correct MIME. Live: `https://<worker-name>.<SUBDOMAIN>.workers.dev`, worker names `one-oven`, `one-oven-<blog-id>`; build writes `dist/<id>/../<id>.wrangler.jsonc` style config so `npx wrangler deploy -c dist/<id>.wrangler.jsonc` works.

## Blogs (each its own origin; five sample sites, one recipe each)

| id | site name | dish id / name | printed | declared bends | agent |
| --- | --- | --- | --- | --- | --- |
| crust-and-crumb | Crust & Crumb | pull-apart-rolls / Pull-apart seeded rolls | 220C 20 min rest 15 | 200C 25 min rest 20; 180C 30 min rest 30 | yes |
| allium-house | Allium House | onion-tart / Onion and cheese tart | 200C 35 min rest 10 | 180C 45 min rest 40 | yes |
| rootbound | Rootbound | roast-roots / Honey-roast carrots and parsnips | 200C 45 min rest 5 | 220C 35 min rest 10; 180C 55 min rest 20 | yes |
| warm-spoon | Warm Spoon | apple-crumble / Apple and oat crumble | 180C 40 min rest 15 | 160C 55 min rest 45; 180C 40 min rest 75 ("covered, served warm not hot") | yes |
| card-box | The Card Box | potato-gratin / Potato gratin | 180C 60 min rest 10 | none | NO: an ordinary recipe page with schema.org JSON-LD only, no manifest. Its dish stays rigid: "printed recipe only, nobody to ask" |

Network names: `<blog_id_with_underscores>_kitchen`, front agent `recipe_author`. Network URL = `<origin>/<network>`.

## Data shapes

Recipe Flex record (`flex.json` on the blog):
```json
{"flex_version":1,"dish":"onion-tart","name":"Onion and cheese tart","site":"Allium House","url":"https://…/",
 "printed":{"temp_c":200,"minutes":35,"rest_max_min":10},
 "bends":[{"temp_c":180,"minutes":45,"rest_max_min":40,"note":"Start it on a hot tray and the base stays crisp."}],
 "limit":{"min_temp_c":180,"max_temp_c":200,"text":"Under 180 the base goes soft."}}
```
`rest_max_min` = longest wait between oven and table. All minutes are multiples of 5. One dish uses one shelf.

`kit/flex.mjs`: `validateFlex(flex) -> {ok, errors:[string]}`; `canItBend(flex, {temp_c, rest_min}) -> Answer`; `printedOf(flex) -> {dish,name,site,url,printed}`.

Answer: `{"dish","asked":{"temp_c","rest_min"},"answer":"yes"|"counter"|"no","offer":{"temp_c","minutes","rest_max_min"},"says":"one short first-person line from the recipe","url"}`.
yes = a declared option at exactly temp_c whose rest_max_min >= rest_min. counter = another declared, non-printed option (nearest temperature first among those that satisfy the rest, else nearest temperature). no = nothing but the printed option is left; offer is the printed option and `says` gives limit.text.
`says` examples: "Yes. 45 minutes at 180, and I can wait 40 under foil. …note", "Not 160. I can do 180 for 45 minutes.", "No. Under 180 the base goes soft."

`kit/solve.mjs`: `solve({serve, shelves, earliest, change_min=10, step=5, items:[{id, options:[{temp_c,minutes,rest_max_min,printed}]}], node_limit}) -> {placed:[{id,option,start,end,rest,shelf}], left_out:[id], temps:[{from,to,temp_c}], exact, nodes}`. Times are minutes from midnight (19:00 = 1140). One cavity, one temperature at a time; `change_min` empty minutes between two temperatures; at most `shelves` dishes at once. Exact branch and bound. Order of goals: most dishes placed; fewest bends; least total rest; latest first start. `exact:false` if node_limit was hit.
`jam({serve, items}) -> [{id, start, end, option, clashes:[id]}]`: every dish at its printed time ending at `serve`.

`kit/ask.mjs`: `negotiate({serve, shelves, earliest, change_min, items:[{id, printed, askable}], known={id:[options]}, ask: async (id,{temp_c,rest_min})=>Answer, on_event, max_questions=12}) -> {plan, before, transcript:[{id, question, answer, placed_after}], offers:{id:[options]}, questions}`. Loop: solve with known options; if every dish fits, stop. Otherwise solve an optimistic version (each askable dish may use any temperature on the board it has not been asked about, minutes = the shorter of printed and printed scaled by temperature, rest up to 90) and ask only the first unanswered question that optimistic plan depends on. Stop when the optimistic plan is no better. A rejected `ask` (offline, declined) marks that dish not askable and goes on. `on_event({type:"plan"|"question"|"answer"|"silent"|"done", ...})` is awaited, so the UI can animate.

`kit/site.mjs`: `fromJsonLd(textOrObject) -> {name, site, printed, ingredients, steps, warnings}` (accepts a page's HTML or raw JSON-LD, @graph and arrays; temperature found in step text, both C and F); `makeSite({recipe, flex, network, brand, origin, theme}) -> Map(path -> string)` with agent-manifest.json, network JSON + hocon, links.json, agent-mcp.json, flex.json, site-actions.js, bridge/*, site.js, index.html, _headers; the caller adds runtime/ and kit/flex.mjs. The four agent blogs are generated with this same function from `blogs/<id>/recipe.html` (plain page with JSON-LD) + `blogs/<id>/flex.json` + `blogs/<id>/theme.json`: that is the proof the tool works.
`kit/zip.mjs`: `zip(Map(path -> string|Uint8Array)) -> Uint8Array` (stored, no compression).

Blog shared actions (same names on the page and the bridge, `effect:"read"`, bridge `callerOrigins:["*"]`): `get_recipe` {} -> printedOf(flex) + ingredients + steps; `can_it_bend` {temp_c:int 100..260, rest_min:int 0..180} -> Answer.

`dist/oven/partners.json`: `[{"id":"allium-house","site":"Allium House","dish":"onion-tart","name":"Onion and cheese tart","page":"http://localhost:8082/","network_url":"http://localhost:8082/allium_house_kitchen"|null,"printed":{…},"swatch":"#hex"}]`. `printed` is what the visitor copied from the public recipe page, so the board can show the jam before contacting anyone.

## Board state (`sites/oven/js/board.js`, no DOM)

`export const board = new Board()` and `class Board extends EventTarget`: `load(partners)`, `state()` (plain JSON: serve "19:00", shelves, dishes [{id,name,site,on,askable,status:"rigid"|"asked"|"silent"|"unasked",offers}], before, plan, transcript, left_page), `setDinner({serve, shelves})`, `setDish({dish, on})`, `askCook({dish,temp_c,rest_min})`, `askAll({on_event})`, `startOver()`, `addSite(network_url)`; operations return `{ok:false, reason}` on bad input; fires `change`.
`sites/oven/js/partners.js`: `class Partners`: `consent(list) -> Promise<Set(origin)>` (one sheet that lists every site and the exact question text; pluggable `askVisitor` for tests), `ask(partner, {temp_c,rest_min})` through `ActionBridgeClient` from `../runtime/action-transport.js` (read its source for the request("execute") payload), 8 s timeout, validates the Answer shape and dish id before use. No contact with an origin before the visitor allows it. `left_page` lists exactly what was sent to whom.

Oven site actions (AGENT owns, wrap `board`): `get_board` read; `set_dinner` write {serve "HH:MM", shelves 1..4}; `set_dish` write {dish, on}; `ask_cook` write {dish,temp_c,rest_min} (consent sheet first when that origin is not yet allowed); `make_plan` write {} (= askAll); `start_over` irreversible {} (clears offers and settings). Bridge shares `plan_oven` read, callerOrigins "*": input {serve, shelves, dishes:[{id, options}]} -> solve() output, so other sites can use the planner.
Network `one_oven`: front `host` (get_board, set_dinner, set_dish, start_over; delegates to) `timekeeper` (get_board, make_plan) and `go_between` (ask_cook, plus the four blog network URLs for open questions such as swaps, tins and make-ahead). link_labels for each blog.

## Look

A mint-green enamel range cooker, seen straight on. Not a chatbot, no cream-and-terracotta, no purple. Page = pale mint enamel (#dbe8e0 family) with near-black ink (#14201b); the oven window is a wide black-glass panel: time runs left to right, shelves are chrome rails, a fixed "Dinner 7:00" line at the right. Heat is the only bright colour: temperature maps on one scale from deep red (160) through orange (200) to yellow-white (220+), used for blocks, the temperature ribbon and the dial. Conflicts: hatched. Type: Archivo variable (width axis: expanded for the title and dial numerals, condensed for block labels) from npm `@fontsource-variable/archivo` (woff2 + OFL copied into fonts/). Works at 390 px wide, keyboard reachable, `prefers-reduced-motion` respected, visible focus, AA contrast.
First view = the oven, already jammed, a counter "2 of 5 ready by 7:00", one main button **Ask the cooks**. Each answer appears as a short speech line on its block. Below: what each dish gave up, the transcript ("What left this page"), the fridge plan (print and .ics), then the assistant section for free text, then a link to `publish.html` ("Give your recipe an agent").
