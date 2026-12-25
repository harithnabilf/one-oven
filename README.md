# One Oven

You are cooking dishes from five recipe sites and you have one oven. Every recipe assumes it has that oven to itself. One Oven asks each recipe's own site how far its dish can bend, then finds a plan where everything is ready for dinner.

With the sample dinner, 2 of 5 dishes fit from the printed recipes. After four short questions to four sites, all 5 fit.

![The oven after asking: five dishes at 180 degrees, all ready by 7:00](submission/screenshot-2-after.png)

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
- An answer can be a counter-offer. The carrots are asked to bake at 180 and wait 40 minutes. They answer: "Not with a 40 minute wait. I can do 180 for 55 minutes, and I can wait 20."
- The planner never works out a temperature or a time itself. It only places settings a recipe site declared.

## How it works

```text
visitor's browser, on the One Oven origin
  board + exact solver (kit/solve.mjs) + question chooser (kit/ask.mjs)
  one_oven network:  host -> timekeeper, go_between     (official runtime, visitor's own key)
        |  after the visitor allows each site
        v
  crust-and-crumb   allium-house   rootbound   warm-spoon      card-box
  recipe_author     recipe_author  recipe_author recipe_author  (no agent)
  get_recipe, can_it_bend: shared reads on each site's own origin
```

1. The board starts from the printed recipes and shows the clash.
2. `negotiate()` works out which single question could improve the plan most, asks that one site `can_it_bend {"temp_c":180,"rest_min":40}`, adds the answer and plans again. It stops when everything fits or no answer could help.
3. The recipe site answers from its own origin, through the action bridge of the official runtime. It gets a temperature and a wait. It does not get the dinner time, the other dishes or the visitor's key.
4. `solve()` is an exact branch and bound search: most dishes ready first, then fewest changes, then the shortest waits.
5. You get a plan to print or add to a calendar, with what each dish gave up and which site said so.

**With a key** (Otari by default, or any provider that allows browser calls), three agents run in the page on the official runtime. `host` talks to you, `timekeeper` makes the plan, and `go_between` asks a recipe site one thing, including open questions such as swaps that the site's own agent network answers. The agents use the same functions as the buttons, so a model can choose what to ask but cannot invent a time.

**Other sites can call One Oven.** Its bridge shares one read, `plan_oven`: send dishes with their settings, get a plan back.

## Give your recipe an agent

`publish.html` is for the person who writes the recipe. Paste the page you already have (the schema.org Recipe data many recipe pages carry is enough), say how far the dish bends, ask it a question to check, and download a small static site with its own agent. Nothing is uploaded. Host it anywhere, then use **Add a recipe site** on the board.

The same function builds the four recipe sites in this repo. It is a separate, dependency-free kit with a command line: see [kit/README.md](kit/README.md). Recipe Flex, its one-file format, is a proposal and not a standard.

## Is it conformant?

Built against [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web) at commit `2775370b561495317472a1edaf879d1dbf28f353`, MVP Profile 0.3. The runtime in `vendor/` is that commit's, unmodified.

- `npm run conformance` runs the organisers' own checker on all five agent sites. Last run: five PASS, on local http, with the checker's scripted model. Full output in [docs/conformance.md](docs/conformance.md).
- `npm test` runs our own tests, including one for each item in section 6 of the spec, using the real runtime.
- [docs/real-model.md](docs/real-model.md) records runs with a real open-weight model.

## Does asking work?

On 400 random dinners, most of them built from synthetic recipes, asking raised the dishes ready on time from 34.4% to 55.6%. The best possible with every setting known was 55.8%. It used 6.5 questions per dinner. Everything fitted in only 12 of the 400, and even the best possible plan manages only 12. The sample dinner on the front page was chosen because it works out. Method, losses and commands: [docs/evaluation.md](docs/evaluation.md).

## What is not real

- The five recipe sites and their recipes were written for this demo. Nobody has tested the recipes or their settings in a kitchen.
- One Oven gives no food safety or allergen advice, and it does not control an oven.
- A static site's `flex.json` is public, so a determined visitor can read every setting at once. A publisher who minds would answer from a server.

## Files

| Path | What |
| --- | --- |
| `sites/oven/` | The board, the publisher page, the agent network and its site actions |
| `blogs/` | The five sample recipe pages and their settings |
| `kit/` | Recipe Flex, solver, question chooser, site maker, command line |
| `scripts/` | Build, serve, conformance, evaluation |
| `tests/` | `npm test` |
| `vendor/agentify-website/` | The official runtime, scripts and templates (Apache-2.0) |

## Made by

Harith Nabil, a Year 1 Software Engineering undergraduate at UKM (National University of Malaysia), working solo. The code, recipes, drawings and text were written with Claude Code and AI agents during the event, from 25 December 2026. MIT licence for everything except third-party parts, which are listed in [THIRD_PARTY.md](THIRD_PARTY.md).
