# Official conformance check

Written by `node scripts/conformance.mjs`. Every status and message below is the output of the official checker, not ours.

- Checker: [conformance/check_site.mjs](https://github.com/cognizant-ai-labs/agentic-web/tree/2775370b561495317472a1edaf879d1dbf28f353/conformance), version 1.0.0, at commit `2775370b561495317472a1edaf879d1dbf28f353`.
- Run: 2026-12-25T08:26:54.488Z, Chrome `Chrome/159.0.8154.112`, Node v22.24.0, as nobody, since Chrome's sandbox refuses root.
- Sites: built by `scripts/build.mjs` and served on this computer, one origin each. This run does not test https hosting. After deploying, run it again with `--live`.
- Model: the checker plays the model from a script (`--scripted-only`). **No real model was called**, because no key was set. Set `CONFORMANCE_OTARI_API_KEY` and run it again to add that one request.
- Official files in `vendor/agentify-website`: 60 compared with the pinned commit, all identical.

The Card Box is not in this list. It is an ordinary recipe page with no agent, on purpose.

| Site | Address checked | Result | Checks |
| --- | --- | --- | --- |
| One Oven | http://127.0.0.1:9340/ | **PASS** | 1 warn, 1 info, 26 pass |
| Crust & Crumb | http://localhost:9341/ | **PASS** | 1 warn, 2 info, 25 pass |
| Allium House | http://localhost:9342/ | **PASS** | 1 warn, 2 info, 25 pass |
| Rootbound | http://localhost:9343/ | **PASS** | 1 warn, 2 info, 25 pass |
| Warm Spoon | http://localhost:9344/ | **PASS** | 1 warn, 2 info, 25 pass |

## One Oven

Result: PASS. The files and the page meet the Stage 1 criteria. The check skipped the real model request (--scripted-only), so it didn't confirm that a real model accepts the page's requests.

| Status | Check | Spec | What the checker said |
| --- | --- | --- | --- |
| PASS | S1 site.url: The URL leads to a published agent-manifest.json | §3.2, §3.3 | Found http://127.0.0.1:9340/agent-manifest.json. |
| WARN | S2 site.https: The site uses HTTPS | §3.2, §3.3 | Uses http on this computer, which is fine for testing. The published site must use https. |
| PASS | M1 manifest.read: agent-manifest.json is a public JSON object | §3.3 | http://127.0.0.1:9340/agent-manifest.json is a JSON object. |
| PASS | M2 manifest.cors: Other sites can read agent-manifest.json (CORS) | §3.2, §3.3 | agent-manifest.json sends Access-Control-Allow-Origin "*". |
| PASS | M3 manifest.networks: The manifest lists each network's name, front_man and hocon | §3.3 | Lists one_oven (front_man host, hocon ./one_oven.network.json). |
| PASS | M4 manifest.router: The manifest names a default or BYOK LLM router | §3.3, §4 | Default router: https://api.otari.ai/api/v1. INFO: Neither publisher_funded nor mock is set, so the reference runtime asks the visitor for their own key before it calls the default router. |
| PASS | M5 manifest.peer_policy: The manifest states a peer policy | §3.3 | allowed_peers lists 4 partner origins. |
| PASS | L1 links.read: links.json, when published, is public JSON | §3.3 | http://127.0.0.1:9340/links.json is public JSON. |
| PASS | N1 network.read: The network file is public | §3.3 | http://127.0.0.1:9340/one_oven.network.json (200). |
| PASS | N2 network.cors: Other sites can read the network file (CORS) | §3.2, §3.3 | The network file sends Access-Control-Allow-Origin "*". |
| PASS | N3 network.parse: The network file is a JSON or HOCON object | §2, §3.3 | Parses as an object. |
| PASS | N4 network.data_only: The network is resolved data | §2, §2.2 | No unresolved substitution or local file path. |
| PASS | N5 network.agents: The network has one or more agents with unique names | §2.1, §6 | 2 agents: host, timekeeper. 7 tools: website_get_board, website_set_dinner, website_set_dish, website_start_over, website_plan_oven, website_ask_cook, website_make_plan. |
| PASS | N6 network.front_agent: The manifest's front_man is an agent in the network | §1.2, §3.1, §3.3 | front_man "host" is an agent in the network. |
| PASS | N7 network.model: At least one agent has instructions | §2.1, §6 | Agents with instructions: host, timekeeper. |
| PASS | N8 network.references: Every tool an agent lists can be found | §2.1, §3.1 | Every tool is found: 1 agent call, 0 coded tools, 0 toolbox tools, 4 partner networks, 0 named links, 0 MCP servers, 8 site actions by name. INFO: Lists site actions by name: website_get_board, website_set_dinner, website_set_dish, website_start_over, website_plan_oven, website_get_board, website_ask_cook, website_make_plan. The spec does not say how a network names a site action, so Stage 1 accepts these names. |
| PASS | N9 network.peers: Partner network URLs use HTTPS and end in a network name | §3.2 | Partners: http://localhost:9341/crust_and_crumb_kitchen, http://localhost:9342/allium_house_kitchen, http://localhost:9343/rootbound_kitchen, http://localhost:9344/warm_spoon_kitchen. |
| PASS | N10 network.grounded: The site offers a grounded capability: MCP, a site action, or a coded or toolbox tool | §6 | site actions named by agents: website_get_board, website_set_dinner, website_set_dish, website_start_over, website_plan_oven, website_get_board, website_ask_cook, website_make_plan; site actions in the manifest's actions.agentTools: get_board, set_dinner, set_dish, ask_cook, make_plan, start_over, plan_oven. |
| PASS | N11 network.private_context: Private-context allow rules name their fields | §2.1, §3.2, §5 | No agent passes private context to another (deny by default). |
| PASS | N12 network.coded_tools: Coded tools come with a declared bundle | §2.2, §5 | No coded tools. |
| PASS | F1 files.secrets: No API key in the public files | §4 | No API key found in the 3 files read. |
| PASS | R1 runtime.reference: How the reference runtime would run the network | not a spec rule | The reference runtime loads it and starts at the front agent. |
| PASS | P1 page.runs: The page runs its published network on a model | §3, §6 | The page made 9 model requests for api.otari.ai with the instructions of host, and it ran the tool the check asked for. The check's script stood in for the model. INFO: The check drove the page with the reference runtime's layout. INFO: The check typed its key in the AI model settings, as a visitor would. INFO: With --local-site, the site's own address on this computer stands for its published address. |
| INFO | P2 page.model: A real model accepts the page's request | §3, §6 | The check skipped the real model request (--scripted-only), so it didn't confirm that a real model accepts the page's requests. |
| PASS | P3 page.grounded: The agents call a grounded capability | §6 | website_get_board was offered to host, called, and its result came back. INFO: host lists the site action website_plan_oven in the files, but the page never offered it. That is expected when the action is offered only to partner sites through the action bridge; otherwise, check that the page registers it. INFO: The check's turns never reached timekeeper, so it can't say whether the page offers its tools: website_ask_cook, website_make_plan. This doesn't change the result. |
| PASS | P4 page.asks: The page asks before an action marked irreversible | §3.1 | website_start_over is marked irreversible (on the reference panel's list). A dialog opened first. The check said no, and nothing was sent. |
| PASS | P5 page.partner: The page asks before it contacts a partner | §3.2, §4 | The page asked before it contacted allium_house_kitchen. The check said no, and the page sent it nothing. |
| PASS | P6 page.key: The visitor's key goes only to the model router | §4 | The check's key went only to the model router (api.otari.ai), and the page sent no provider a key of its own. |

## Crust & Crumb

Result: PASS. The files and the page meet the Stage 1 criteria. The check skipped the real model request (--scripted-only), so it didn't confirm that a real model accepts the page's requests.

| Status | Check | Spec | What the checker said |
| --- | --- | --- | --- |
| PASS | S1 site.url: The URL leads to a published agent-manifest.json | §3.2, §3.3 | Found http://localhost:9341/agent-manifest.json. |
| WARN | S2 site.https: The site uses HTTPS | §3.2, §3.3 | Uses http on this computer, which is fine for testing. The published site must use https. |
| PASS | M1 manifest.read: agent-manifest.json is a public JSON object | §3.3 | http://localhost:9341/agent-manifest.json is a JSON object. |
| PASS | M2 manifest.cors: Other sites can read agent-manifest.json (CORS) | §3.2, §3.3 | agent-manifest.json sends Access-Control-Allow-Origin "*". |
| PASS | M3 manifest.networks: The manifest lists each network's name, front_man and hocon | §3.3 | Lists crust_and_crumb_kitchen (front_man recipe_author, hocon ./crust_and_crumb_kitchen.network.json). |
| PASS | M4 manifest.router: The manifest names a default or BYOK LLM router | §3.3, §4 | Default router: https://api.otari.ai/api/v1. INFO: Neither publisher_funded nor mock is set, so the reference runtime asks the visitor for their own key before it calls the default router. |
| PASS | M5 manifest.peer_policy: The manifest states a peer policy | §3.3 | The manifest lists no partner origin, so the reference runtime calls a partner only through a named link: at the address bound to it, or one the visitor enters. |
| PASS | L1 links.read: links.json, when published, is public JSON | §3.3 | http://localhost:9341/links.json is public JSON. |
| PASS | N1 network.read: The network file is public | §3.3 | http://localhost:9341/crust_and_crumb_kitchen.network.json (200). |
| PASS | N2 network.cors: Other sites can read the network file (CORS) | §3.2, §3.3 | The network file sends Access-Control-Allow-Origin "*". |
| PASS | N3 network.parse: The network file is a JSON or HOCON object | §2, §3.3 | Parses as an object. |
| PASS | N4 network.data_only: The network is resolved data | §2, §2.2 | No unresolved substitution or local file path. |
| PASS | N5 network.agents: The network has one or more agents with unique names | §2.1, §6 | 1 agent: recipe_author. 2 tools: website_get_recipe, website_can_it_bend. INFO: One agent. §6 asks for a two-agent network; Stage 1 accepts one. |
| PASS | N6 network.front_agent: The manifest's front_man is an agent in the network | §1.2, §3.1, §3.3 | front_man "recipe_author" is an agent in the network. |
| PASS | N7 network.model: At least one agent has instructions | §2.1, §6 | Agents with instructions: recipe_author. |
| PASS | N8 network.references: Every tool an agent lists can be found | §2.1, §3.1 | Every tool is found: 0 agent calls, 0 coded tools, 0 toolbox tools, 0 partner networks, 0 named links, 0 MCP servers, 2 site actions by name. INFO: Lists site actions by name: website_get_recipe, website_can_it_bend. The spec does not say how a network names a site action, so Stage 1 accepts these names. |
| PASS | N9 network.peers: Partner network URLs use HTTPS and end in a network name | §3.2 | No partner networks. |
| PASS | N10 network.grounded: The site offers a grounded capability: MCP, a site action, or a coded or toolbox tool | §6 | site actions named by agents: website_get_recipe, website_can_it_bend; site actions in the manifest's actions.agentTools: get_recipe, can_it_bend. |
| PASS | N11 network.private_context: Private-context allow rules name their fields | §2.1, §3.2, §5 | No agent passes private context to another (deny by default). |
| PASS | N12 network.coded_tools: Coded tools come with a declared bundle | §2.2, §5 | No coded tools. |
| PASS | F1 files.secrets: No API key in the public files | §4 | No API key found in the 3 files read. |
| PASS | R1 runtime.reference: How the reference runtime would run the network | not a spec rule | The reference runtime loads it and starts at the front agent. |
| PASS | P1 page.runs: The page runs its published network on a model | §3, §6 | The page made 5 model requests for api.otari.ai with the instructions of recipe_author, and it ran the tool the check asked for. The check's script stood in for the model. INFO: The check drove the page with the reference runtime's layout. INFO: The check typed its key in the AI model settings, as a visitor would. INFO: With --local-site, the site's own address on this computer stands for its published address. |
| INFO | P2 page.model: A real model accepts the page's request | §3, §6 | The check skipped the real model request (--scripted-only), so it didn't confirm that a real model accepts the page's requests. |
| PASS | P3 page.grounded: The agents call a grounded capability | §6 | website_get_recipe was offered to recipe_author, called, and its result came back. |
| INFO | P4 page.asks: The page asks before an action marked irreversible | §3.1 | No action an agent can call is marked irreversible, so none needed a question. |
| PASS | P5 page.partner: The page asks before it contacts a partner | §3.2, §4 | No partner. |
| PASS | P6 page.key: The visitor's key goes only to the model router | §4 | The check's key went only to the model router (api.otari.ai), and the page sent no provider a key of its own. |

## Allium House

Result: PASS. The files and the page meet the Stage 1 criteria. The check skipped the real model request (--scripted-only), so it didn't confirm that a real model accepts the page's requests.

| Status | Check | Spec | What the checker said |
| --- | --- | --- | --- |
| PASS | S1 site.url: The URL leads to a published agent-manifest.json | §3.2, §3.3 | Found http://localhost:9342/agent-manifest.json. |
| WARN | S2 site.https: The site uses HTTPS | §3.2, §3.3 | Uses http on this computer, which is fine for testing. The published site must use https. |
| PASS | M1 manifest.read: agent-manifest.json is a public JSON object | §3.3 | http://localhost:9342/agent-manifest.json is a JSON object. |
| PASS | M2 manifest.cors: Other sites can read agent-manifest.json (CORS) | §3.2, §3.3 | agent-manifest.json sends Access-Control-Allow-Origin "*". |
| PASS | M3 manifest.networks: The manifest lists each network's name, front_man and hocon | §3.3 | Lists allium_house_kitchen (front_man recipe_author, hocon ./allium_house_kitchen.network.json). |
| PASS | M4 manifest.router: The manifest names a default or BYOK LLM router | §3.3, §4 | Default router: https://api.otari.ai/api/v1. INFO: Neither publisher_funded nor mock is set, so the reference runtime asks the visitor for their own key before it calls the default router. |
| PASS | M5 manifest.peer_policy: The manifest states a peer policy | §3.3 | The manifest lists no partner origin, so the reference runtime calls a partner only through a named link: at the address bound to it, or one the visitor enters. |
| PASS | L1 links.read: links.json, when published, is public JSON | §3.3 | http://localhost:9342/links.json is public JSON. |
| PASS | N1 network.read: The network file is public | §3.3 | http://localhost:9342/allium_house_kitchen.network.json (200). |
| PASS | N2 network.cors: Other sites can read the network file (CORS) | §3.2, §3.3 | The network file sends Access-Control-Allow-Origin "*". |
| PASS | N3 network.parse: The network file is a JSON or HOCON object | §2, §3.3 | Parses as an object. |
| PASS | N4 network.data_only: The network is resolved data | §2, §2.2 | No unresolved substitution or local file path. |
| PASS | N5 network.agents: The network has one or more agents with unique names | §2.1, §6 | 1 agent: recipe_author. 2 tools: website_get_recipe, website_can_it_bend. INFO: One agent. §6 asks for a two-agent network; Stage 1 accepts one. |
| PASS | N6 network.front_agent: The manifest's front_man is an agent in the network | §1.2, §3.1, §3.3 | front_man "recipe_author" is an agent in the network. |
| PASS | N7 network.model: At least one agent has instructions | §2.1, §6 | Agents with instructions: recipe_author. |
| PASS | N8 network.references: Every tool an agent lists can be found | §2.1, §3.1 | Every tool is found: 0 agent calls, 0 coded tools, 0 toolbox tools, 0 partner networks, 0 named links, 0 MCP servers, 2 site actions by name. INFO: Lists site actions by name: website_get_recipe, website_can_it_bend. The spec does not say how a network names a site action, so Stage 1 accepts these names. |
| PASS | N9 network.peers: Partner network URLs use HTTPS and end in a network name | §3.2 | No partner networks. |
| PASS | N10 network.grounded: The site offers a grounded capability: MCP, a site action, or a coded or toolbox tool | §6 | site actions named by agents: website_get_recipe, website_can_it_bend; site actions in the manifest's actions.agentTools: get_recipe, can_it_bend. |
| PASS | N11 network.private_context: Private-context allow rules name their fields | §2.1, §3.2, §5 | No agent passes private context to another (deny by default). |
| PASS | N12 network.coded_tools: Coded tools come with a declared bundle | §2.2, §5 | No coded tools. |
| PASS | F1 files.secrets: No API key in the public files | §4 | No API key found in the 3 files read. |
| PASS | R1 runtime.reference: How the reference runtime would run the network | not a spec rule | The reference runtime loads it and starts at the front agent. |
| PASS | P1 page.runs: The page runs its published network on a model | §3, §6 | The page made 5 model requests for api.otari.ai with the instructions of recipe_author, and it ran the tool the check asked for. The check's script stood in for the model. INFO: The check drove the page with the reference runtime's layout. INFO: The check typed its key in the AI model settings, as a visitor would. INFO: With --local-site, the site's own address on this computer stands for its published address. |
| INFO | P2 page.model: A real model accepts the page's request | §3, §6 | The check skipped the real model request (--scripted-only), so it didn't confirm that a real model accepts the page's requests. |
| PASS | P3 page.grounded: The agents call a grounded capability | §6 | website_get_recipe was offered to recipe_author, called, and its result came back. |
| INFO | P4 page.asks: The page asks before an action marked irreversible | §3.1 | No action an agent can call is marked irreversible, so none needed a question. |
| PASS | P5 page.partner: The page asks before it contacts a partner | §3.2, §4 | No partner. |
| PASS | P6 page.key: The visitor's key goes only to the model router | §4 | The check's key went only to the model router (api.otari.ai), and the page sent no provider a key of its own. |

## Rootbound

Result: PASS. The files and the page meet the Stage 1 criteria. The check skipped the real model request (--scripted-only), so it didn't confirm that a real model accepts the page's requests.

| Status | Check | Spec | What the checker said |
| --- | --- | --- | --- |
| PASS | S1 site.url: The URL leads to a published agent-manifest.json | §3.2, §3.3 | Found http://localhost:9343/agent-manifest.json. |
| WARN | S2 site.https: The site uses HTTPS | §3.2, §3.3 | Uses http on this computer, which is fine for testing. The published site must use https. |
| PASS | M1 manifest.read: agent-manifest.json is a public JSON object | §3.3 | http://localhost:9343/agent-manifest.json is a JSON object. |
| PASS | M2 manifest.cors: Other sites can read agent-manifest.json (CORS) | §3.2, §3.3 | agent-manifest.json sends Access-Control-Allow-Origin "*". |
| PASS | M3 manifest.networks: The manifest lists each network's name, front_man and hocon | §3.3 | Lists rootbound_kitchen (front_man recipe_author, hocon ./rootbound_kitchen.network.json). |
| PASS | M4 manifest.router: The manifest names a default or BYOK LLM router | §3.3, §4 | Default router: https://api.otari.ai/api/v1. INFO: Neither publisher_funded nor mock is set, so the reference runtime asks the visitor for their own key before it calls the default router. |
| PASS | M5 manifest.peer_policy: The manifest states a peer policy | §3.3 | The manifest lists no partner origin, so the reference runtime calls a partner only through a named link: at the address bound to it, or one the visitor enters. |
| PASS | L1 links.read: links.json, when published, is public JSON | §3.3 | http://localhost:9343/links.json is public JSON. |
| PASS | N1 network.read: The network file is public | §3.3 | http://localhost:9343/rootbound_kitchen.network.json (200). |
| PASS | N2 network.cors: Other sites can read the network file (CORS) | §3.2, §3.3 | The network file sends Access-Control-Allow-Origin "*". |
| PASS | N3 network.parse: The network file is a JSON or HOCON object | §2, §3.3 | Parses as an object. |
| PASS | N4 network.data_only: The network is resolved data | §2, §2.2 | No unresolved substitution or local file path. |
| PASS | N5 network.agents: The network has one or more agents with unique names | §2.1, §6 | 1 agent: recipe_author. 2 tools: website_get_recipe, website_can_it_bend. INFO: One agent. §6 asks for a two-agent network; Stage 1 accepts one. |
| PASS | N6 network.front_agent: The manifest's front_man is an agent in the network | §1.2, §3.1, §3.3 | front_man "recipe_author" is an agent in the network. |
| PASS | N7 network.model: At least one agent has instructions | §2.1, §6 | Agents with instructions: recipe_author. |
| PASS | N8 network.references: Every tool an agent lists can be found | §2.1, §3.1 | Every tool is found: 0 agent calls, 0 coded tools, 0 toolbox tools, 0 partner networks, 0 named links, 0 MCP servers, 2 site actions by name. INFO: Lists site actions by name: website_get_recipe, website_can_it_bend. The spec does not say how a network names a site action, so Stage 1 accepts these names. |
| PASS | N9 network.peers: Partner network URLs use HTTPS and end in a network name | §3.2 | No partner networks. |
| PASS | N10 network.grounded: The site offers a grounded capability: MCP, a site action, or a coded or toolbox tool | §6 | site actions named by agents: website_get_recipe, website_can_it_bend; site actions in the manifest's actions.agentTools: get_recipe, can_it_bend. |
| PASS | N11 network.private_context: Private-context allow rules name their fields | §2.1, §3.2, §5 | No agent passes private context to another (deny by default). |
| PASS | N12 network.coded_tools: Coded tools come with a declared bundle | §2.2, §5 | No coded tools. |
| PASS | F1 files.secrets: No API key in the public files | §4 | No API key found in the 3 files read. |
| PASS | R1 runtime.reference: How the reference runtime would run the network | not a spec rule | The reference runtime loads it and starts at the front agent. |
| PASS | P1 page.runs: The page runs its published network on a model | §3, §6 | The page made 5 model requests for api.otari.ai with the instructions of recipe_author, and it ran the tool the check asked for. The check's script stood in for the model. INFO: The check drove the page with the reference runtime's layout. INFO: The check typed its key in the AI model settings, as a visitor would. INFO: With --local-site, the site's own address on this computer stands for its published address. |
| INFO | P2 page.model: A real model accepts the page's request | §3, §6 | The check skipped the real model request (--scripted-only), so it didn't confirm that a real model accepts the page's requests. |
| PASS | P3 page.grounded: The agents call a grounded capability | §6 | website_get_recipe was offered to recipe_author, called, and its result came back. |
| INFO | P4 page.asks: The page asks before an action marked irreversible | §3.1 | No action an agent can call is marked irreversible, so none needed a question. |
| PASS | P5 page.partner: The page asks before it contacts a partner | §3.2, §4 | No partner. |
| PASS | P6 page.key: The visitor's key goes only to the model router | §4 | The check's key went only to the model router (api.otari.ai), and the page sent no provider a key of its own. |

## Warm Spoon

Result: PASS. The files and the page meet the Stage 1 criteria. The check skipped the real model request (--scripted-only), so it didn't confirm that a real model accepts the page's requests.

| Status | Check | Spec | What the checker said |
| --- | --- | --- | --- |
| PASS | S1 site.url: The URL leads to a published agent-manifest.json | §3.2, §3.3 | Found http://localhost:9344/agent-manifest.json. |
| WARN | S2 site.https: The site uses HTTPS | §3.2, §3.3 | Uses http on this computer, which is fine for testing. The published site must use https. |
| PASS | M1 manifest.read: agent-manifest.json is a public JSON object | §3.3 | http://localhost:9344/agent-manifest.json is a JSON object. |
| PASS | M2 manifest.cors: Other sites can read agent-manifest.json (CORS) | §3.2, §3.3 | agent-manifest.json sends Access-Control-Allow-Origin "*". |
| PASS | M3 manifest.networks: The manifest lists each network's name, front_man and hocon | §3.3 | Lists warm_spoon_kitchen (front_man recipe_author, hocon ./warm_spoon_kitchen.network.json). |
| PASS | M4 manifest.router: The manifest names a default or BYOK LLM router | §3.3, §4 | Default router: https://api.otari.ai/api/v1. INFO: Neither publisher_funded nor mock is set, so the reference runtime asks the visitor for their own key before it calls the default router. |
| PASS | M5 manifest.peer_policy: The manifest states a peer policy | §3.3 | The manifest lists no partner origin, so the reference runtime calls a partner only through a named link: at the address bound to it, or one the visitor enters. |
| PASS | L1 links.read: links.json, when published, is public JSON | §3.3 | http://localhost:9344/links.json is public JSON. |
| PASS | N1 network.read: The network file is public | §3.3 | http://localhost:9344/warm_spoon_kitchen.network.json (200). |
| PASS | N2 network.cors: Other sites can read the network file (CORS) | §3.2, §3.3 | The network file sends Access-Control-Allow-Origin "*". |
| PASS | N3 network.parse: The network file is a JSON or HOCON object | §2, §3.3 | Parses as an object. |
| PASS | N4 network.data_only: The network is resolved data | §2, §2.2 | No unresolved substitution or local file path. |
| PASS | N5 network.agents: The network has one or more agents with unique names | §2.1, §6 | 1 agent: recipe_author. 2 tools: website_get_recipe, website_can_it_bend. INFO: One agent. §6 asks for a two-agent network; Stage 1 accepts one. |
| PASS | N6 network.front_agent: The manifest's front_man is an agent in the network | §1.2, §3.1, §3.3 | front_man "recipe_author" is an agent in the network. |
| PASS | N7 network.model: At least one agent has instructions | §2.1, §6 | Agents with instructions: recipe_author. |
| PASS | N8 network.references: Every tool an agent lists can be found | §2.1, §3.1 | Every tool is found: 0 agent calls, 0 coded tools, 0 toolbox tools, 0 partner networks, 0 named links, 0 MCP servers, 2 site actions by name. INFO: Lists site actions by name: website_get_recipe, website_can_it_bend. The spec does not say how a network names a site action, so Stage 1 accepts these names. |
| PASS | N9 network.peers: Partner network URLs use HTTPS and end in a network name | §3.2 | No partner networks. |
| PASS | N10 network.grounded: The site offers a grounded capability: MCP, a site action, or a coded or toolbox tool | §6 | site actions named by agents: website_get_recipe, website_can_it_bend; site actions in the manifest's actions.agentTools: get_recipe, can_it_bend. |
| PASS | N11 network.private_context: Private-context allow rules name their fields | §2.1, §3.2, §5 | No agent passes private context to another (deny by default). |
| PASS | N12 network.coded_tools: Coded tools come with a declared bundle | §2.2, §5 | No coded tools. |
| PASS | F1 files.secrets: No API key in the public files | §4 | No API key found in the 3 files read. |
| PASS | R1 runtime.reference: How the reference runtime would run the network | not a spec rule | The reference runtime loads it and starts at the front agent. |
| PASS | P1 page.runs: The page runs its published network on a model | §3, §6 | The page made 5 model requests for api.otari.ai with the instructions of recipe_author, and it ran the tool the check asked for. The check's script stood in for the model. INFO: The check drove the page with the reference runtime's layout. INFO: The check typed its key in the AI model settings, as a visitor would. INFO: With --local-site, the site's own address on this computer stands for its published address. |
| INFO | P2 page.model: A real model accepts the page's request | §3, §6 | The check skipped the real model request (--scripted-only), so it didn't confirm that a real model accepts the page's requests. |
| PASS | P3 page.grounded: The agents call a grounded capability | §6 | website_get_recipe was offered to recipe_author, called, and its result came back. |
| INFO | P4 page.asks: The page asks before an action marked irreversible | §3.1 | No action an agent can call is marked irreversible, so none needed a question. |
| PASS | P5 page.partner: The page asks before it contacts a partner | §3.2, §4 | No partner. |
| PASS | P6 page.key: The visitor's key goes only to the model router | §4 | The check's key went only to the model router (api.otari.ai), and the page sent no provider a key of its own. |
