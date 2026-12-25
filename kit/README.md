# Recipe kit

Give a recipe page its own agent, and plan one oven around several recipes. Plain ES modules with no dependencies. Everything except `cli.mjs` also runs in a browser.

A recipe page prints one temperature and one time. The cook often has a second dish that needs another. The person who wrote the recipe usually knows what else would work, and this kit gives them a place to write it down: a small `flex.json` file. The kit then turns the page into an agentic website that answers "can this dish go in at 180 and wait half an hour?" for readers, and for agents on other sites.

The planner is not only for food. `solve()` works for anything that holds one setting at a time: `node examples/shared-kiln.mjs` plans three pottery loads in one kiln, with made-up numbers.

## Try it

From the project root, with Node 22 or newer:

```shell
node kit/cli.mjs read page.html > flex.json          # draft from the page's schema.org data
# edit flex.json: add "url", and the settings you allow under "bends"
node kit/cli.mjs check flex.json
node kit/cli.mjs ask flex.json 180 30
node kit/cli.mjs make page.html flex.json --origin https://recipes.example.com --out my-site
```

`my-site` is a static folder. Put it on any static host. It holds your page with two sections added: a form that answers with no key, and the assistant for free text, which uses the visitor's own key. The `_headers` file is in the format Cloudflare and Netlify read. On other hosts, send the same headers yourself.

The four recipe sites in `../blogs/` are made with the same function. `node scripts/build.mjs` builds them and runs the official `build_network.mjs --check` on each one.

## Recipe Flex

Recipe Flex is a format we propose. It is not a standard.

```json
{
  "flex_version": 1,
  "dish": "onion-tart",
  "name": "Onion and cheese tart",
  "site": "Allium House",
  "url": "https://recipes.example.com/",
  "printed": { "temp_c": 200, "minutes": 35, "rest_max_min": 10 },
  "bends": [
    { "temp_c": 180, "minutes": 45, "rest_max_min": 40, "note": "Start it on a hot tray and the base stays crisp." }
  ],
  "limit": { "min_temp_c": 180, "max_temp_c": 200, "text": "Under 180 the base goes soft." }
}
```

- `printed` is the setting in the recipe. `bends` are the other settings its author allows.
- `rest_max_min` is the longest wait between the oven and the table, in minutes.
- Baking times and waits are multiples of 5.
- Temperatures are 100 to 260 C, times 5 to 600 minutes and waits 0 to 180 minutes. The longest texts are 100 characters for `dish` and `name`, 60 for `site`, and 160 for a `note` and for the text of `limit`. `RANGE` and `LIMITS` in `flex.mjs` hold these numbers, and `make` stops with a message when a record breaks one.
- The kit only ever offers a setting that is in the file. It does not work out new ones.

An answer has `dish`, `asked`, `answer`, `offer`, `says`, `note` and `url`. `says` is the whole line, such as "I cannot wait 40 minutes. I can do 180 for 55 minutes, and I can wait 20. They come out softer, with less crust." `note` is the author's note on the offered setting alone, or an empty string.

### Who can see the settings

By default a site made with the kit answers one question at a time. It does not write `flex.json` to the web, and its page has no list of settings. That is a courtesy and not a secret: a static site has to carry the settings to answer from them, so anyone can open `recipe-data.js` and read them all.

- To share them, pass `publishTable: true` to `makeSite`, or `--publish-table` to `make`. The page then shows the table, links to `flex.json`, and any site may read that file. Where a table is public, reading it is better than asking.
- To keep them private, do not use a static site. Answer from a server of your own with the same two actions, `get_recipe` and `can_it_bend`, and leave `recipe-data.js` out.

## The modules

| File | What it gives you |
| --- | --- |
| `flex.mjs` | `validateFlex(flex)`, `canItBend(flex, {temp_c, rest_min})`, `printedOf(flex)`, and `isOption(option)` to check a setting another site sent |
| `solve.mjs` | `solve({serve, shelves, earliest, items})` plans one oven, `jam({serve, items})` shows the clash |
| `ask.mjs` | `negotiate({...})` asks recipes only the questions the plan depends on |
| `site.mjs` | `fromJsonLd(htmlOrJson)`, `makeSite({...})`, `networkName(siteName)`, `dishId(recipeName)` |
| `zip.mjs` | `zip(map)` makes a ZIP file in memory |
| `templates.mjs` | the fixed files `makeSite` writes |
| `cli.mjs` | the commands above, for Node only |

### Use it in your own page or tool

```js
import { fromJsonLd, makeSite } from "./kit/site.mjs";

const recipe = fromJsonLd(pageHtml);         // read recipe.warnings and fill in what is missing
const files = makeSite({
  recipe,
  flex,                                       // your flex.json, parsed
  network: "allium_house_kitchen",
  brand: "Allium House",
  origin: "https://recipes.example.com",
  theme: { primary: "#2a5f36" },              // optional colours
  page: pageHtml,                             // optional: keep your own page and add to it
  publishTable: false,                        // true also publishes every setting as flex.json
});
// files is a Map of path -> text. Add the official runtime at runtime/ and flex.mjs at kit/flex.mjs.
```

`makeSite` puts the two sections where your page has `<!-- recipe-agent -->`, or else at the end of `<main>`, `<article>` or `<body>`. Without `page`, it writes a plain recipe page.

`fromJsonLd` accepts a page's HTML, a JSON-LD text or a parsed object, with `@graph`, arrays, `HowToSection` and `HowToTip`. It reads the oven temperature from the step text. A Fahrenheit number is rounded to the nearest 10 C with a warning, and a gas mark is left for you to fill in.

## What other sites can call

Each site shares two reads through its action bridge, with any origin, because both give no more than the page and its form give any reader:

- `get_recipe` with no input: the printed setting, ingredients, steps, tin and notes.
- `can_it_bend` with `temp_c` (100 to 260) and `rest_min` (0 to 180): an answer of `yes`, `counter` or `no`, the setting to use, one line from the recipe, and the author's note.

The network's name is the site name plus `_kitchen`, its front agent is `recipe_author`, and its address is `<origin>/<network>`.

## Limits

- One recipe per site.
- The kit does not judge food safety or allergens.
- `make` copies the official browser runtime from `../vendor/agentify-website/runtime` (Apache-2.0, commit `2775370`). If you copy the kit elsewhere, bring that folder too, or say where it is with `--runtime DIR`.
