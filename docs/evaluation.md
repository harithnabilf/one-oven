# Does asking work? A seeded evaluation

Run on 2026-12-25 with Node v22.24.0 on Intel(R) Xeon(R) Processor @ 2.10GHz.

```
node scripts/evaluate.mjs --dinners 400 --seed 1900
```

This file is written by that command. Every number except the times is the same on every run with the same seed.

## What this is, and is not

- 400 random dinners for 19:00, each with 4 to 7 dishes, 1 to 3 shelves and an oven free from 16:00, 16:30 or 17:00.
- Each dinner has 1 to 3 of the five sample recipes. **The rest are synthetic flex records**: numbers from a random generator, not recipes. See `syntheticFlex()` in `scripts/evaluate.mjs`.
- About one synthetic dish in four has nobody to ask, and one askable site in twenty does not reply.
- The order of questions inside `negotiate()` was chosen by looking at seeds 2026, 7, 11, 12 and 13, with an earlier version of the synthetic records. The default seed, 1900, was not looked at before this report was first written.
- It measures the planner and its choice of questions. It says nothing about taste, and nobody cooked or used anything for it.

## Results

| Way of planning | Dishes ready by dinner | Dinners where everything fits | Questions per dinner |
| --- | --- | --- | --- |
| Printed times only | 755 of 2197 (34.4%) | 0 of 400 (0.0%) | 0 |
| **One Oven: `negotiate()`** | 1221 of 2197 (55.6%) | 12 of 400 (3.0%) | 6.5 (most 12) |
| Every temperature on the board, asked up front with no wait | 1209 of 2197 (55.0%) | 11 of 400 (2.8%) | 14.5 (most 35) |
| Every temperature on the board, asked up front at waits of 0, 30, 60 and 90 | 1226 of 2197 (55.8%) | 12 of 400 (3.0%) | 57.1 (most 140) |
| Every declared setting known (one file per site, if every site published its table) | 1227 of 2197 (55.8%) | 12 of 400 (3.0%) | 0, and 4.0 files read |

The last row is the ceiling: no way of planning can fit more dishes. Where recipe sites publish their tables, reading them is the better choice, and asking is for sites that do not publish one, that answer from a server, or that are asked an open question.

- Asking helped in 346 of 400 dinners (86.5%). In 54 dinners something was left out and asking did not add a dish.
- Against the 4-wait survey, `negotiate()` used 11.4% of the questions. It fitted fewer dishes in 5 dinners and more in 0.
- Against the survey with no wait, it used 44.8% of the questions. It fitted fewer dishes in 4 dinners and more in 15.

## Where it falls short

- **These dinners are hard, and asking rarely saves all of one.** Everything fitted in 12 of 400 dinners, and even the ceiling manages only 12. On average, asking added 1.2 dishes to a dinner.
- **It ended with fewer dishes than the ceiling in 6 of 400 dinners (1.5%)**, 6 dishes in all.
  - 4: It reached the limit of questions.
  - 1: The better plan needs a temperature that was not on the board, so nobody asked about it.
  - 1: The recipe had a faster option than the page guessed or was told about, so it never asked for it.
- It stops asking as soon as every dish fits, or no answer could add a dish. So with the same number of dishes, its plan bent more dishes than the ceiling in 5 dinners, and had the same bends but a longer total rest in 19.
- In 52 dinners it asked at least one question and gained nothing.
- It hit the limit of 12 questions in 50 dinners.

Dinners it lost. Look at one with `node scripts/evaluate.mjs --seed 1900 --case N`.

| Case | Dishes | Fitted | Ceiling | Questions | Why |
| --- | --- | --- | --- | --- | --- |
| 3 | 6 | 3 | 4 | 12 | It reached the limit of questions. |
| 19 | 5 | 1 | 2 | 6 | The better plan needs a temperature that was not on the board, so nobody asked about it. |
| 160 | 6 | 3 | 4 | 12 | It reached the limit of questions. |
| 197 | 7 | 2 | 3 | 12 | It reached the limit of questions. |
| 253 | 6 | 3 | 4 | 9 | The recipe had a faster option than the page guessed or was told about, so it never asked for it. |
| 343 | 6 | 3 | 4 | 12 | It reached the limit of questions. |

## Time

| | Median | 95th percentile | Slowest |
| --- | --- | --- | --- |
| One exact plan, every option known | 0.04 ms | 0.13 ms | 0.46 ms |
| All the planning in one `negotiate()` (no network) | 1.53 ms | 11.3 ms | 72.7 ms |

Every plan above was proved best by the solver. None hit the search limit.

## The dinner on the front page

The five sample recipes, 3 shelves, oven free from 14:00, dinner at 19:00: 2 of 5 fit with printed times, 5 of 5 after 4 questions. The ceiling is 5. This dinner was picked for the demo, so read the table above for how asking does in general.
