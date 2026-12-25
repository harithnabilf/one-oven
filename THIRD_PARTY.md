# Third-party material

| What | Where | Licence |
| --- | --- | --- |
| Official browser runtime, build scripts and templates from [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web), commit `2775370b561495317472a1edaf879d1dbf28f353`, unmodified. The runtime is a patched copy of nsDeploy and bundles LangChain code. | `vendor/agentify-website/` | Apache-2.0, see `vendor/agentify-website/LICENSE` and `vendor/agentify-website/runtime/LICENSE.txt` |
| Parts adapted from the official templates (same repository and commit): the action bridge page, the assistant styles, the page script and the shared agent rules | `kit/templates.mjs`, `kit/site.mjs`, `sites/oven/site.js`, `sites/oven/assistant.css`, `sites/oven/one_oven.hocon`, `tests/oven-agent.test.mjs` | Apache-2.0, changed for this entry |
| Archivo variable font, latin subset, from the npm package `@fontsource-variable/archivo` 5.3.1 | `sites/oven/fonts/` | SIL Open Font License 1.1, see `sites/oven/fonts/OFL.txt` |
| Official conformance check, run from a separate clone, not shipped | `scripts/conformance.mjs` calls it | Apache-2.0 |
| Playwright and Chromium, used only for browser tests and the screen recording, not shipped | tests, `submission/` | Apache-2.0, BSD-style |

Everything else, including the recipes, the five recipe sites, the drawings, the solver and the
rest of the kit, was made for this entry and is under the MIT licence in `LICENSE`.

The recipes and recipe sites are samples written for the demo. They are not real businesses.
