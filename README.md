# One Oven

You are cooking dishes from five recipe sites and you have one oven. Every recipe assumes it has that oven to itself. One Oven asks each recipe's own site how far its dish can bend, then finds a plan where everything is ready for dinner.

With the sample dinner, 2 of 5 dishes fit from the printed recipes. After four short questions to four sites, all 5 fit.

![The oven after asking: five dishes at 180 degrees, all ready by 7:00](submission/screenshot-2-after.png)

**Live:** [one-oven.harithnabilf.workers.dev](https://one-oven.harithnabilf.workers.dev/). Press **Ask the cooks**. No sign-in and no AI key.

Video: VIDEO_URL

## Run it

```bash
npm start
```

Node 22.15 or newer. There is nothing to install. It builds six static sites and serves each on its own local origin: the oven at http://127.0.0.1:8080/ and the recipe sites at `localhost:8081` to `8085`. Open the oven and press **Ask the cooks**. No AI key is needed.

## Why this needs an open agentic web

A recipe page prints one temperature and one time. Whether the tart survives 20 degrees less, and what that costs the crust, is known to the person who wrote it. A general chatbot has to guess. Here the author writes the answer down once, their own site gives it to any visitor's agent, and the credit and the link stay with them.

So the sites really do matter:

- The Card Box publishes an ordinary recipe page with no agent. Its gratin cannot move, because there is nobody to ask.
- Say no to a site in the permission sheet and its dish stays fixed too.
- An answer can be a counter-offer. The carrots are asked to bake at 180 and wait 40 minutes. They answer: "I cannot wait 40 minutes. I can do 180 for 55 minutes, and I can wait 20."
- The plan never holds a temperature or a time that this page worked out, only settings a recipe site declared. The page does guess baking times when it chooses what to ask, and no plan uses those guesses.

## How it works

```text
visitor's browser, on the One Oven origin
  board + exact solver (kit/solve.mjs) + question chooser (kit/ask.mjs)
  one_oven network:  host -> timekeeper     (official runtime, visitor's own key)
        |  after the visitor allows each site
        v
  crust-and-crumb   allium-house   rootbound   warm-spoon      card-box
  recipe_author     recipe_author  recipe_author recipe_author  (no agent)
  get_recipe, can_it_bend: shared reads on each site's own origin
```

1. The board starts from the printed recipes and shows the clash.
2. `negotiate()` makes a hopeful plan, picks one question that plan depends on, asks that one site `can_it_bend {"temp_c":180,"rest_min":40}`, adds the answer and plans again. It stops when everything fits, when it expects no answer to help, or after 12 questions. This part is plain code on both sides. No AI is used, and the page says so.
3. The recipe site answers from its own origin, through the action bridge of the official runtime. It gets a temperature and a wait. It does not get the dinner time, the other dishes or the visitor's key.
4. `solve()` is an exact branch and bound search: most dishes ready first, then fewest changes, then the shortest waits.
5. You get a plan to print or add to a calendar, with what each dish gave up and which site said so.

**With a key** (Otari by default, or any provider that allows browser calls), two agents run in the page on the official runtime. `host` talks to you and changes the dinner. `timekeeper` asks about temperatures and waits and makes the plan. For an open question, such as a swap, `host` asks the recipe site's own agent network, which then runs in your browser too, after a permission card. The agents use the same functions as the buttons, so a model can choose what to ask, but it cannot put an invented time on the board.

**Other sites can call One Oven.** Its bridge shares one read, `plan_oven`: send dishes with their settings, get a plan back.

## Why ask, and not just read a file?

If a site publishes its whole table of settings, reading the table is better, and our own evaluation says so. Asking is for the other cases: a site that keeps its table to itself, a site that answers from a server because the answer changes, and open questions such as "can I swap the cheese?", which the site's own agent answers. Sites made with our kit do not publish the table as a file for other sites unless the author switches that on, though anyone who opens the site's scripts can find it (see "What is not real").

## Give your recipe an agent

`publish.html` is for the person who writes the recipe. Paste the page you already have (the schema.org Recipe data many recipe pages carry is enough), say how far the dish bends, ask it a question to check, and download a small static site with its own agent. Nothing is uploaded. Host it on Cloudflare or Netlify, or on any https host that sends the headers listed in `_headers`, then use **Add a recipe site** on the board.

The same function builds the four recipe sites in this repo. It is a separate, dependency-free kit with a command line: see [kit/README.md](kit/README.md). Recipe Flex, its one-file format, is a proposal and not a standard.

## Is it conformant?

Built against [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web) at commit `2775370b561495317472a1edaf879d1dbf28f353`, MVP Profile 0.3. The runtime in `vendor/` is that commit's, unmodified.

- `npm run conformance` runs the organisers' own checker on all five agent sites. Last run: five PASS on the live sites, over https, with the checker's scripted model standing in for a real one. Full output in [docs/conformance.md](docs/conformance.md).
- `npm test` runs our own tests, including at least one for each item in section 6 of the spec. They run the real runtime and the built sites in Node, with a scripted model and stand-ins for fetch and the bridge frame, so they do not cover https hosting. `npm run e2e` runs the main flow in a real browser, if Playwright is installed.
- The chat is **not fully reliable**. A free hosted model got 3 of 6 test runs fully right and 3 partly. In one of those three the plan was right but the answer ran out of time. That test ran on a local copy of this page. The live page has not been tried with a real model, and we have never sent a request to Otari, the default provider. A 4B open model got 6 of 12 fully right, 5 partly and 1 wrong. We had tuned the wording on almost the same six questions. So under every answer the page's own code, not the model, prints which recipe sites were really asked. The other five free hosted models we tried were busy or missing that evening. Everything else on the page works without a model. What went wrong: [docs/real-model.md](docs/real-model.md).

## Does asking work?

On 400 random dinners, each a mix of sample and synthetic recipes (63% synthetic), asking raised the dishes ready on time from 34.4% to 55.6%. The best possible with every setting known was 55.8%. It used 6.5 questions per dinner. Everything fitted in only 12 of the 400, and even the best possible plan manages only 12. The sample dinner on the front page was chosen because it works out. Method, losses and commands: [docs/evaluation.md](docs/evaluation.md).

## Known limits

- The official runtime shows a dialog only for actions marked irreversible. Section 3.1 of the spec asks for a review before every write, so this page adds its own short preview when an agent changes the dinner.
- If a recipe site redirects its bridge page to another origin, a browser follows it inside the hidden frame. The page then refuses to talk to it, so no question is sent, but that second origin is contacted. The board's own manifest request refuses redirects. The official runtime's requests, used when an agent opens a recipe site's network, follow them.
- The planner handles one recipe per site and one oven with one temperature at a time.
- We checked the page in Chromium, Chrome and Edge. Firefox and Safari have not been tried.

## What is not real

- The five recipe sites and their recipes were written for this demo. Nobody has tested the recipes or their settings in a kitchen.
- One Oven gives no food safety or allergen advice, and it does not control an oven.
- A static site has no secrets. Each recipe site carries its settings in `recipe-data.js`, so a determined visitor can read them all. An author who minds would answer the same two questions from a server.

## Put it online

You need a free Cloudflare account and the name of its `workers.dev` subdomain. Each recipe site needs its own origin, so one GitHub Pages site is not enough. These commands build for the live addresses and deploy six Workers with static files only: the oven and five recipe sites.

```bash
npx wrangler@4.177.0 login
node scripts/deploy.mjs SUBDOMAIN --dry-run
node scripts/deploy.mjs SUBDOMAIN
```

If you fork this, put your repository's address in `sites.config.json` first, so the pages link to it. `node scripts/conformance.mjs --live SUBDOMAIN` then runs the organisers' check on your deployed sites.

## Files

| Path | What |
| --- | --- |
| `sites/oven/` | The board, the publisher page, the agent network and its site actions |
| `blogs/` | The five sample recipe pages and their settings |
| `kit/` | Recipe Flex, solver, question chooser, site maker, command line |
| `examples/` | The same planner on a shared pottery kiln |
| `scripts/` | Build, serve, deploy, conformance, evaluation |
| `tests/` | `npm test` |
| `vendor/agentify-website/` | The official runtime, scripts and templates (Apache-2.0) |

## Made by

Harith Nabil, a Year 1 Software Engineering undergraduate at UKM (National University of Malaysia), working solo. The code, recipes, drawings and text were written with Claude Code and AI agents during the event, from 25 December 2026. MIT licence, except for third-party and adapted parts, which are listed in [THIRD_PARTY.md](THIRD_PARTY.md).
