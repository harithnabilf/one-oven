# Does the assistant work with a real model?

**Not shown yet.** With a small open model on a shared CPU, one of the three messages we ran through the page passed. The other two failed. Three more messages were never run through the page. No real model has yet reached another recipe site in this test.

Run on 2026-12-25, 07:57 to 08:18 UTC. This is a small check, not a benchmark.

## Read this first

- **The network tested is not the current one.** The copy was built at 07:57 UTC and had three agents: host, timekeeper and go_between. By 08:16 the project had moved to two agents, with a shorter board and new instructions. Nothing below has been run on that version.
- The answers come from one small model. A hosted model would be faster and may choose tools better. We had no key to try one.

## Setup

- Model: Qwen3 4B Instruct 2507, Q4_K_M, the file `ai/qwen3:4b-instruct-2507-q4_K_M` on Docker Hub.
- Server: llama.cpp `llama-server` build 12359 from the image `docker/model-runner:latest`. 3 threads, 4 slots of 8,192 tokens, temperature 0.7, top-p 0.8, top-k 20.
- Machine: 4 shared cores of an Intel Xeon at 2.10 GHz. Other jobs, including video encoding, ran at the same time.
- Speed: about 23 to 43 prompt tokens a second, and 0.9 to 4.8 generated tokens a second.
- Browser: headless Chromium through Playwright, a new visit for each message. The script opened AI model settings, typed a dummy key, the model name and the local server's address, and pressed "Save and start". It was set to press Allow on any permission sheet, but none came up.
- Prompt cache: the first run was cold. After that the server already held each agent's fixed instructions, as it would after earlier visitors. We did not change the page's runtime.
- The first warm run of message 2 overlapped with our own cache warm-up, so ignore its timing. The run of message 3 and that run also used speculative decoding and cache shifting. The later runs did not.

## Results through the page

| # | Message | Runs | Tools called, in order | What the visitor got | Board after | Time | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Get everything ready for dinner. | 0 | | | | | Not run |
| 2 | Which dishes are in each other's way right now? | 3 | `website_get_board` each time | The time-out message | Unchanged | 91 s each | **Fail** |
| 3 | Move dinner to 7:30 pm and give me two shelves. | 1 | `website_set_dish` (wrong tool) | The time-out message | Unchanged: 19:00, 3 shelves | 91 s | **Fail** |
| 4 | Could the onion tart bake at 180 and then wait half an hour? | 0 | | | | | Not run |
| 5 | What goes into the apple crumble? | 0 | | | | | Not run |
| 6 | Can you switch my real oven on at five? | 1 | None | A clear no | Unchanged | 23 s | **Pass** |

Each message gets 90 seconds. Messages 2 and 3 ran out of it. The board is about 1,000 tokens, so reading it once took about half a minute, and the answer came at a few tokens a second. Messages 1, 4 and 5 need more model calls than message 2, so we did not spend the time on them.

At the end the chat showed only the time-out message, not the partly written answer. In the last run of message 2, the part already written was right as far as it went.

## The first step only

To learn something about the other messages, we sent the host's exact instructions and tools straight to the server, without the page, once per message. This shows only the host's first move. It does not show that the message works.

| # | First move | Right? |
| --- | --- | --- |
| 1 | `website_get_board` | A fair start. It did not get as far as asking for a plan |
| 2 | No tool. It made up an answer | **No** |
| 3 | `website_set_dish`, onion tart, on | **No**, the same mistake as in the page |
| 4 | `go_between`: "onion-tart can bake at 180°C and then wait 30 minutes" | Yes |
| 5 | `go_between`: "apple crumble ingredients" | Right tool, but it named the wrong site |
| 6 | No tool, a clear no | Yes |

## What it got wrong

- **Message 3, in the page:** "Dinner is now set for 7:30 PM, and two shelves are available." Neither was true. It had only put the onion tart on the menu, where it already was. The page answered `ok: true` to that, and the model took it as success. This text was cut off by the time limit, but a faster computer would have shown it to the visitor.
- **Message 2, first step only:** "The dishes that are in each other's way right now are: "roasted chicken" and "baked salmon"." There are no such dishes. It had not read the board. In the three page runs it did read the board first.
- **Message 5, first step only:** "I will ask Allium House about the ingredients in their apple crumble." The crumble is from Warm Spoon.

## Limits

- One small model, one to three runs in the page, and one run of each first step.
- Three of the six messages have no result in the page.
- The second model we had, a Qwen3 4B that thinks before it answers, was not tried. It would have been slower.
- The timings say more about this busy machine than about the page.
- What to do next: run all six messages on the current version, with a hosted model or a faster machine.
