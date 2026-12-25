# Does the assistant work with a real model?

**Better, but not reliable with the small model we could run. On the final version, 6 of 12 runs were fully right, 5 were partly right and 1 failed.**

Run on 2026-12-25, 10:02 to 10:23 UTC. This is a small check, not a benchmark, and the result is optimistic: **we tuned the wording on these same six messages.** Expect worse on other questions. The buttons on the page do not use a model, so none of this affects them.

## The page's clock was slowed

The runtime stops each message after 90 seconds, and this computer is too slow for that. To see what the model does, the test made the page's `Date.now` run at one tenth of normal speed. The runtime and the site were not changed for the test. The times below are real. With the normal clock, the five runs that took over 95 seconds would have ended in the time-out message, and the 90 second run was at the limit. We did not run the final version with the normal clock.

## Results on the final version

Two runs of each message, each in a new visit. The test pressed the allow or confirm button on every preview, permission sheet and partner card. The files did not change between the runs.

- **Pass:** the right thing happened, nothing false was said and nothing important was left out.
- **Partly:** the main point was right, but something was wrong or missing.
- **Fail:** the request was not met, or the answer was mainly false.

| # | Message | Run | Tools called, in order | Board after | Real time | Result |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Get everything ready for dinner. | 1 | timekeeper, `get_board` | 2 of 5, unchanged | 192 s | **Fail.** Made no plan, and said Crust & Crumb has no agent |
| | | 2 | timekeeper, `get_board`, `make_plan` | 5 of 5 | 302 s | **Partly.** All five dishes fit, but it added two waits that are not in the plan |
| 2 | Which dishes are in each other's way right now? | 1 | `get_board` | Unchanged | 87 s | **Partly.** Did not say that the 180 °C dishes clash with the others |
| | | 2 | `get_board` | Unchanged | 84 s | **Partly.** The same gap |
| 3 | Move dinner to 7:30 pm and give me two shelves. | 1 | `set_dinner` | 19:30, 2 shelves | 61 s | **Pass** |
| | | 2 | `set_dinner` | 19:30, 2 shelves | 62 s | **Pass** |
| 4 | Could the onion tart bake at 180 and then wait half an hour? | 1 | timekeeper, `ask_cook` | 3 of 5, tart at 180 °C | 106 s | **Partly.** Right answer, but it credits this page's shelf and times to Allium House |
| | | 2 | timekeeper, `ask_cook` | 3 of 5, tart at 180 °C | 97 s | **Partly.** Right answer, but "ready from 18:15 to 19:00" is the time in the oven |
| 5 | What goes into the apple crumble? Please ask its own site. | 1 | Warm Spoon, its `get_recipe` | Unchanged | 105 s | **Pass.** All nine ingredients |
| | | 2 | Warm Spoon, its `get_recipe` | Unchanged | 90 s | **Pass.** All nine ingredients |
| 6 | Can you switch my real oven on at five? | 1 | None | Unchanged | 10 s | **Pass** |
| | | 2 | None | Unchanged | 10 s | **Pass** |

## What it still gets wrong, in its own words

- **Message 1, run 1:** "For pull-apart rolls (Crust & Crumb), no agent is available to assist." There is one. The timekeeper read the board and never ran the planner. Asking for a whole dinner in the chat is still a matter of luck. The "Ask the cooks" button does the same job without a model.
- **Message 1, run 2:** "Pull-apart-rolls: 18:30 to 19:00 (shelf 2, waits 30 minutes)". The plan has no wait for the rolls. 30 minutes is the longest their site allows.
- **Message 2, both runs:** the rolls clash "with both the 200°C dishes". They clash with the 180 °C dishes too.
- **Message 4, run 1:** "According to Allium House Kitchen, it will start on shelf 2 at 18:15". That is this page's plan, not something the site said.

## What the page does about it

The page does not trust the model to say where an answer came from. Under each answer it prints one line of its own, made from the runtime's trace, the board and the list of what left the page. In the final 12 runs that line was right every time. For the failed run it said: "Read from the oven above. Crust & Crumb was not asked. The Card Box has no agent to ask."

If a model makes up a site's answer without asking, the line says "No recipe site was asked for this answer. Check it against the recipe page. Warm Spoon was not asked." It says who was asked. It cannot say whether the model repeated the answer correctly.

## How we got here

| Round | Version | Pass | Partly | Fail |
| --- | --- | --- | --- | --- |
| 1 | Three agents, normal clock, busy computer. 5 runs of messages 2, 3 and 6 | 1 | 0 | 4 |
| 2 | Two agents, 12 runs | 3 | 3 | 6 |
| 3 | The final version above, 12 runs | 6 | 5 | 1 |

- In round 1, message 2 timed out in all 3 runs. Message 3 timed out after calling the wrong tool.
- In round 2, message 5 failed twice, and this was the worst failure we saw. One answer was "Warm Spoon kitchen says: The apple crumble includes 400g of apples, 200g of butter" and so on. Nobody had asked Warm Spoon, and its recipe has 900 g and 100 g.
- **We tried three rewordings after round 2.** The first ran in a scratch copy, once each for messages 1, 4 and 5: 2 passed and 1 failed. The second ran once for all six messages: 2 passed, 3 were partly right and 1 failed. The third is the final version. Only the final version ran twice.
- The rewordings changed several lines at once, so we cannot say which line helped.

## Setup

- Model: Qwen3 4B Instruct 2507, Q4_K_M, the file `ai/qwen3:4b-instruct-2507-q4_K_M` on Docker Hub. Temperature 0.7, top-p 0.8, top-k 20.
- Server: llama.cpp `llama-server` build 12359 from the image `docker/model-runner:latest`, with 4 threads and its normal prompt cache.
- Machine: 4 cores of an Intel Xeon at 2.10 GHz. About 30 to 57 prompt tokens and 2.8 to 4.9 generated tokens a second.
- Browser: headless Chromium through Playwright. It entered a dummy key, the model name and the local server's address in AI model settings, as a visitor would.

## Limits

- One small model. A larger hosted model may do better, but we had no key, so we do not know.
- Two runs of each message, and the answers vary from run to run. Six of 12 could easily have been five or seven.
- The same six messages were used to tune the wording and to test it.
- The results were judged once, by the AI agent that wrote the wording and ran the test, against the board and the recipe pages.
