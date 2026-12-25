#!/usr/bin/env node
/**
 * How well does asking work? A seeded evaluation over random dinners.
 *
 *   node scripts/evaluate.mjs [--dinners 400] [--seed 1900] [--out docs/evaluation.md]
 *   node scripts/evaluate.mjs --case 17      print one dinner and what happened in it
 *
 * The dinners mix the five sample recipes with SYNTHETIC flex records made by
 * syntheticFlex() below. Nobody cooked anything, and nobody used the site: this measures
 * the planner and the choice of questions, not food.
 */
import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { canItBend, validateFlex } from '../kit/flex.mjs';
import { negotiate } from '../kit/ask.mjs';
import { solve } from '../kit/solve.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const opt = (temp_c, minutes, rest_max_min, note) => ({ temp_c, minutes, rest_max_min, ...(note ? { note } : {}) });
const sample = (dish, name, site, printed, bends, limit, askable = true) => ({
  flex_version: 1, dish, name, site, url: `https://${site.toLowerCase().replace(/[^a-z]+/g, '-')}.example/`, printed, bends, ...(limit ? { limit } : {}), askable,
});

/** The five sample dishes, with the numbers their sites declare. */
export const SAMPLES = Object.freeze([
  sample('pull-apart-rolls', 'Pull-apart seeded rolls', 'Crust & Crumb', opt(220, 20, 15), [opt(200, 25, 20), opt(180, 30, 30)]),
  sample('onion-tart', 'Onion and cheese tart', 'Allium House', opt(200, 35, 10),
    [opt(180, 45, 40, 'Start it on a hot tray and the base stays crisp.')],
    { min_temp_c: 180, max_temp_c: 200, text: 'Under 180 the base goes soft.' }),
  sample('roast-roots', 'Honey-roast carrots and parsnips', 'Rootbound', opt(200, 45, 5), [opt(220, 35, 10), opt(180, 55, 20)]),
  sample('apple-crumble', 'Apple and oat crumble', 'Warm Spoon', opt(180, 40, 15), [opt(160, 55, 45), opt(180, 40, 75)]),
  sample('potato-gratin', 'Potato gratin', 'The Card Box', opt(180, 60, 10), [], undefined, false),
]);
const SAMPLE_BLOGS = { 'pull-apart-rolls': 'crust-and-crumb', 'onion-tart': 'allium-house', 'roast-roots': 'rootbound', 'apple-crumble': 'warm-spoon' };

/** Mulberry32: a small seeded random generator, so every run gives the same dinners. */
export function random(seed) {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A made-up record, for testing only. Not a real recipe. Cooler bends bake longer and hotter
 * ones shorter, by an amount that varies a lot, so the guess inside kit/ask.mjs is often
 * wrong. One bend in four keeps the printed temperature and waits longer instead. One dish
 * in four has nobody to ask.
 */
export function syntheticFlex(rand, n) {
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const five = (value, low, high) => Math.min(high, Math.max(low, Math.round(value / 5) * 5));
  const printed = opt(pick([160, 170, 180, 180, 190, 200, 200, 220]), five(20 + rand() * 60, 20, 80), five(rand() * 20, 0, 20));
  const bends = [];
  const taken = new Set([`${printed.temp_c}/${printed.minutes}/${printed.rest_max_min}`]);
  for (let wanted = pick([0, 1, 1, 2, 2, 3]); wanted > 0; wanted -= 1) {
    const stays = rand() < 0.25;
    const temp_c = stays ? printed.temp_c : Math.min(240, Math.max(140, printed.temp_c + pick([-40, -20, -20, -10, 10, 20, 20])));
    const scale = ((printed.temp_c - 100) / (temp_c - 100)) ** (0.4 + rand() * 1.6);
    const minutes = stays ? printed.minutes : five(printed.minutes * scale * (0.85 + rand() * 0.3), 10, 150);
    const bend = opt(temp_c, minutes, stays ? five(printed.rest_max_min + 20 + rand() * 60, 20, 90) : five(rand() * 60, 0, 60));
    const key = `${bend.temp_c}/${bend.minutes}/${bend.rest_max_min}`;
    if (!taken.has(key)) bends.push(bend);
    taken.add(key);
  }
  return {
    flex_version: 1, dish: `synthetic-${n}`, name: `Synthetic dish ${n}`, site: 'Synthetic', url: 'https://synthetic.example/', printed, bends, askable: rand() >= 0.25,
  };
}

/** One random dinner: 4 to 7 dishes, 1 to 3 of them sample recipes, the rest synthetic. */
export function randomDinner(seed, index) {
  const rand = random(seed * 100003 + index);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const size = pick([4, 5, 5, 6, 6, 7]);
  const fromSamples = [...SAMPLES].map((flex) => [rand(), flex]).sort((a, b) => a[0] - b[0]).slice(0, pick([1, 2, 3])).map(([, flex]) => flex);
  const dishes = [...fromSamples, ...Array.from({ length: size - fromSamples.length }, (_, n) => syntheticFlex(rand, n + 1))];
  // One askable site in twenty does not reply.
  return { index, serve: 1140, shelves: pick([1, 2, 2, 3, 3]), earliest: pick([960, 990, 1020]), change_min: 10,
    dishes: dishes.map((flex) => ({ ...flex, silent: flex.askable && rand() < 0.05 })) };
}

const optionsOf = (flex, offers) => [{ ...flex.printed, printed: true }, ...offers.map((o) => ({ ...o, printed: false }))];
const planWith = (dinner, offersOf) => solve({ ...dinner, items: dinner.dishes.map((f) => ({ id: f.dish, options: optionsOf(f, offersOf(f)) })) });
const reachable = (flex) => flex.askable && !flex.silent;
const measure = (plan) => ({
  dishes: plan.placed.length,
  bends: plan.placed.filter((p) => !p.option.printed).length,
  rest: plan.placed.reduce((sum, p) => sum + p.rest, 0),
});

/** Ask every cook about every temperature on the board, at each of these waits, then plan. */
function askEverything(dinner, waits) {
  const temps = [...new Set(dinner.dishes.map((f) => f.printed.temp_c))];
  let questions = 0;
  const plan = planWith(dinner, (flex) => {
    if (!flex.askable) return [];
    // A silent site costs one question, then nobody keeps asking.
    if (flex.silent) { questions += 1; return []; }
    const heard = temps.flatMap((temp_c) => waits.map((rest_min) => canItBend(flex, { temp_c, rest_min }).offer));
    questions += heard.length;
    return heard.filter((o) => JSON.stringify(o) !== JSON.stringify(opt(flex.printed.temp_c, flex.printed.minutes, flex.printed.rest_max_min)));
  });
  return { ...measure(plan), questions };
}

/** Run one dinner every way. */
export async function runDinner(dinner, { max_questions = 12 } = {}) {
  const items = dinner.dishes.map((f) => ({ id: f.dish, printed: f.printed, askable: f.askable }));
  const ask = async (id, question) => {
    const flex = dinner.dishes.find((f) => f.dish === id);
    if (flex.silent) throw new Error('No reply.');
    return canItBend(flex, question);
  };
  const talk = (limit) => negotiate({ ...dinner, items, ask, max_questions: limit });
  const started = performance.now();
  const talked = await talk(max_questions);
  const negotiateMs = performance.now() - started;
  const solveStarted = performance.now();
  const all = planWith(dinner, (flex) => (reachable(flex) ? flex.bends : []));
  const solveMs = performance.now() - solveStarted;

  const ceiling = measure(all);
  const asked = { ...measure(talked.plan), questions: talked.questions };
  let why = null;
  if (asked.dishes < ceiling.dishes) {
    const patient = await talk(200);
    const board = new Set([...dinner.dishes.map((f) => f.printed.temp_c), ...Object.values(patient.offers).flat().map((o) => o.temp_c)]);
    if (patient.plan.placed.length >= ceiling.dishes) why = 'questions';
    else if (all.placed.some((p) => !board.has(p.option.temp_c))) why = 'temperature';
    else why = 'guess';
  }
  return {
    index: dinner.index,
    size: dinner.dishes.length,
    askable: dinner.dishes.filter((f) => f.askable).length,
    reachable: dinner.dishes.filter(reachable).length,
    printed: measure(talked.before),
    negotiate: asked,
    oneWait: askEverything(dinner, [0]),
    fourWaits: askEverything(dinner, [0, 30, 60, 90]),
    ceiling,
    why,
    exact: all.exact && talked.plan.exact,
    times: { negotiateMs, solveMs },
    transcript: talked.transcript,
  };
}

/** Run many dinners and add them up. Everything but `times` is the same on every run. */
export async function evaluate({ dinners = 400, seed = 1900, max_questions = 12 } = {}) {
  await runDinner(randomDinner(seed, 0)); // warm up, not counted
  const runs = [];
  for (let i = 1; i <= dinners; i += 1) runs.push(await runDinner(randomDinner(seed, i), { max_questions }));
  const sum = (read) => runs.reduce((total, run) => total + read(run), 0);
  const count = (test) => runs.filter(test).length;
  const ways = ['printed', 'negotiate', 'oneWait', 'fourWaits', 'ceiling'];
  const spread = (read) => {
    const sorted = runs.map(read).sort((a, b) => a - b);
    const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
    return { median: at(0.5), p95: at(0.95), max: sorted[sorted.length - 1] };
  };
  const short = (other) => count((r) => r.negotiate.dishes < r[other].dishes);
  const same = (r) => r.negotiate.dishes === r.ceiling.dishes;
  return {
    dinners, seed, max_questions,
    dishes: sum((r) => r.size),
    askable: sum((r) => r.askable),
    reachable: sum((r) => r.reachable),
    table: Object.fromEntries(ways.map((way) => [way, {
      dishes: sum((r) => r[way].dishes),
      full: count((r) => r[way].dishes === r.size),
      questions: sum((r) => r[way].questions ?? 0),
      questionsMax: Math.max(...runs.map((r) => r[way].questions ?? 0)),
    }])),
    gained: count((r) => r.negotiate.dishes > r.printed.dishes),
    noGain: count((r) => r.negotiate.dishes === r.printed.dishes && r.printed.dishes < r.size),
    worse: { ceiling: short('ceiling'), oneWait: short('oneWait'), fourWaits: short('fourWaits') },
    beats: { oneWait: count((r) => r.negotiate.dishes > r.oneWait.dishes), fourWaits: count((r) => r.negotiate.dishes > r.fourWaits.dishes) },
    lostDishes: sum((r) => r.ceiling.dishes - r.negotiate.dishes),
    moreBends: count((r) => same(r) && r.negotiate.bends > r.ceiling.bends),
    moreRest: count((r) => same(r) && r.negotiate.bends === r.ceiling.bends && r.negotiate.rest > r.ceiling.rest),
    why: Object.fromEntries(['questions', 'temperature', 'guess'].map((why) => [why, count((r) => r.why === why)])),
    wasted: count((r) => r.negotiate.questions > 0 && r.negotiate.dishes === r.printed.dishes),
    hitCap: count((r) => r.negotiate.questions >= max_questions),
    inexact: count((r) => !r.exact),
    failures: runs.filter((r) => r.why).map(({ index, size, negotiate: n, ceiling, why }) => ({ index, size, got: n.dishes, could: ceiling.dishes, questions: n.questions, why })),
    times: { negotiate: spread((r) => r.times.negotiateMs), solve: spread((r) => r.times.solveMs) },
  };
}

const pct = (part, whole) => `${((100 * part) / whole).toFixed(1)}%`;
const ms = (value) => `${value.toFixed(value < 10 ? 2 : 1)} ms`;
const WHY = {
  questions: 'It reached the limit of questions.',
  temperature: 'The better plan needs a temperature that was not on the board, so nobody asked about it.',
  guess: 'The recipe had a faster option than the page guessed or was told about, so it never asked for it.',
};

function report(r, { command, contract }) {
  const row = (label, way) => {
    const t = r.table[way];
    const asked = way === 'printed' ? '0' : way === 'ceiling' ? `0, and ${(r.reachable / r.dinners).toFixed(1)} files read` : `${(t.questions / r.dinners).toFixed(1)} (most ${t.questionsMax})`;
    return `| ${label} | ${t.dishes} of ${r.dishes} (${pct(t.dishes, r.dishes)}) | ${t.full} of ${r.dinners} (${pct(t.full, r.dinners)}) | ${asked} |`;
  };
  const worst = r.failures.slice(0, 12);
  return `# Does asking work? A seeded evaluation

Run on ${new Date().toISOString().slice(0, 10)} with Node ${process.version} on ${cpus()[0]?.model ?? 'an unknown CPU'}.

\`\`\`
${command}
\`\`\`

This file is written by that command. Every number except the times is the same on every run with the same seed.

## What this is, and is not

- ${r.dinners} random dinners for 19:00, each with 4 to 7 dishes, 1 to 3 shelves and an oven free from 16:00, 16:30 or 17:00.
- Each dinner has 1 to 3 of the five sample recipes. **The rest are synthetic flex records**: numbers from a random generator, not recipes. See \`syntheticFlex()\` in \`scripts/evaluate.mjs\`.
- About one synthetic dish in four has nobody to ask, and one askable site in twenty does not reply.
- The order of questions inside \`negotiate()\` was chosen by looking at seeds 2026, 7, 11, 12 and 13, with an earlier version of the synthetic records. The default seed, 1900, was not looked at before this report was first written.
- It measures the planner and its choice of questions. It says nothing about taste, and nobody cooked or used anything for it.

## Results

| Way of planning | Dishes ready by dinner | Dinners where everything fits | Questions per dinner |
| --- | --- | --- | --- |
${row('Printed times only', 'printed')}
${row('**One Oven: `negotiate()`**', 'negotiate')}
${row('Every temperature on the board, asked up front with no wait', 'oneWait')}
${row('Every temperature on the board, asked up front at waits of 0, 30, 60 and 90', 'fourWaits')}
${row('Every declared setting known (one file per site, if every site published its table)', 'ceiling')}

The last row is the ceiling: no way of planning can fit more dishes. Where recipe sites publish their tables, reading them is the better choice, and asking is for sites that do not publish one, that answer from a server, or that are asked an open question.

- Asking helped in ${r.gained} of ${r.dinners} dinners (${pct(r.gained, r.dinners)}). In ${r.noGain} dinners something was left out and asking did not add a dish.
- Against the 4-wait survey, \`negotiate()\` used ${pct(r.table.negotiate.questions, r.table.fourWaits.questions)} of the questions. It fitted fewer dishes in ${r.worse.fourWaits} dinners and more in ${r.beats.fourWaits}.
- Against the survey with no wait, it used ${pct(r.table.negotiate.questions, r.table.oneWait.questions)} of the questions. It fitted fewer dishes in ${r.worse.oneWait} dinners and more in ${r.beats.oneWait}.

## Where it falls short

- **These dinners are hard, and asking rarely saves all of one.** Everything fitted in ${r.table.negotiate.full} of ${r.dinners} dinners, and even the ceiling manages only ${r.table.ceiling.full}. On average, asking added ${((r.table.negotiate.dishes - r.table.printed.dishes) / r.dinners).toFixed(1)} dishes to a dinner.
- **It ended with fewer dishes than the ceiling in ${r.worse.ceiling} of ${r.dinners} dinners (${pct(r.worse.ceiling, r.dinners)})**, ${r.lostDishes} dishes in all.
${Object.entries(r.why).map(([why, n]) => `  - ${n}: ${WHY[why]}`).join('\n')}
- It stops asking as soon as every dish fits, or no answer could add a dish. So with the same number of dishes, its plan bent more dishes than the ceiling in ${r.moreBends} dinners, and had the same bends but a longer total rest in ${r.moreRest}.
- In ${r.wasted} dinners it asked at least one question and gained nothing.
- It hit the limit of ${r.max_questions} questions in ${r.hitCap} dinners.
${worst.length ? `
Dinners it lost${r.failures.length > worst.length ? ` (first ${worst.length} of ${r.failures.length})` : ''}. Look at one with \`node scripts/evaluate.mjs --seed ${r.seed} --case N\`.

| Case | Dishes | Fitted | Ceiling | Questions | Why |
| --- | --- | --- | --- | --- | --- |
${worst.map((f) => `| ${f.index} | ${f.size} | ${f.got} | ${f.could} | ${f.questions} | ${WHY[f.why]} |`).join('\n')}
` : ''}
## Time

| | Median | 95th percentile | Slowest |
| --- | --- | --- | --- |
| One exact plan, every option known | ${ms(r.times.solve.median)} | ${ms(r.times.solve.p95)} | ${ms(r.times.solve.max)} |
| All the planning in one \`negotiate()\` (no network) | ${ms(r.times.negotiate.median)} | ${ms(r.times.negotiate.p95)} | ${ms(r.times.negotiate.max)} |

${r.inexact === 0 ? 'Every plan above was proved best by the solver. None hit the search limit.' : `${r.inexact} dinners hit the search limit, so their plans may not be best.`}

## The dinner on the front page

The five sample recipes, 3 shelves, oven free from 14:00, dinner at 19:00: ${contract.printed.dishes} of 5 fit with printed times, ${contract.negotiate.dishes} of 5 after ${contract.negotiate.questions} questions. The ceiling is ${contract.ceiling.dishes}. This dinner was picked for the demo, so read the table above for how asking does in general.
`;
}

/** The embedded samples must match what the blogs publish, or the numbers are about something else. */
function checkSamples() {
  for (const flex of SAMPLES) {
    const { ok, errors } = validateFlex(flex);
    if (!ok) throw new Error(`${flex.dish}: ${errors.join(' ')}`);
    const file = join(ROOT, 'blogs', SAMPLE_BLOGS[flex.dish] ?? '-', 'flex.json');
    if (!existsSync(file)) continue;
    const published = JSON.parse(readFileSync(file, 'utf8'));
    const numbers = (f) => JSON.stringify([f.printed, ...f.bends].map((o) => [o.temp_c, o.minutes, o.rest_max_min]));
    if (numbers(published) !== numbers(flex)) throw new Error(`${relative(ROOT, file)} and SAMPLES in scripts/evaluate.mjs disagree.`);
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    dinners: { type: 'string', default: '400' }, seed: { type: 'string', default: '1900' }, out: { type: 'string', default: 'docs/evaluation.md' }, case: { type: 'string' },
  } });
  const [dinners, seed] = [Number(values.dinners), Number(values.seed)];
  if (!Number.isInteger(dinners) || dinners < 1 || !Number.isInteger(seed)) throw new Error('--dinners and --seed must be whole numbers.');
  checkSamples();
  if (values.case) {
    const dinner = randomDinner(seed, Number(values.case));
    const { transcript, ...run } = await runDinner(dinner);
    console.log(`Case ${values.case}: ${dinner.shelves} shelves, oven free from ${dinner.earliest}, dinner at ${dinner.serve}`);
    for (const f of dinner.dishes) {
      const list = [f.printed, ...f.bends].map((o) => `${o.temp_c}C ${o.minutes} min rest ${o.rest_max_min}`).join(' | ');
      console.log(`  ${f.dish}${f.askable ? (f.silent ? ' (silent)' : '') : ' (nobody to ask)'}: ${list}`);
    }
    for (const t of transcript) console.log(`  ask ${t.id} ${t.question.temp_c}C, wait ${t.question.rest_min}: ${t.answer?.says ?? t.reason} -> ${t.placed_after} fit`);
    console.log(JSON.stringify(run, null, 2));
    return;
  }
  const result = await evaluate({ dinners, seed });
  const contract = await runDinner({ index: 0, serve: 1140, shelves: 3, earliest: 840, change_min: 10, dishes: SAMPLES });
  const out = resolve(ROOT, values.out);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, report(result, { command: `node scripts/evaluate.mjs --dinners ${dinners} --seed ${seed}`, contract }));
  const { failures, ...totals } = result;
  console.log(JSON.stringify(totals, null, 2));
  console.log(`Wrote ${out}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
