import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LIMITS, canItBend, isOption, printedOf, validateFlex } from '../kit/flex.mjs';
import { jam, solve } from '../kit/solve.mjs';
import { negotiate } from '../kit/ask.mjs';
import { SAMPLES, evaluate, random, syntheticFlex } from '../scripts/evaluate.mjs';

const DINNER = { serve: 1140, shelves: 3, earliest: 960, change_min: 10 };
const tart = SAMPLES.find((f) => f.dish === 'onion-tart');
const crumble = SAMPLES.find((f) => f.dish === 'apple-crumble');
const rolls = SAMPLES.find((f) => f.dish === 'pull-apart-rolls');
const gratin = SAMPLES.find((f) => f.dish === 'potato-gratin');

const optionsOf = (flex) => [{ ...bare(flex.printed), printed: true }, ...flex.bends.map((b) => ({ ...bare(b), printed: false }))];
const itemsOf = (list) => list.map((flex) => ({ id: flex.dish, printed: flex.printed, askable: flex.askable }));
const askFrom = (list, log = []) => async (id, question) => {
  log.push({ id, ...question });
  return canItBend(list.find((f) => f.dish === id), question);
};
function bare({ temp_c, minutes, rest_max_min }) { return { temp_c, minutes, rest_max_min }; }

/** Check a plan minute by minute, without using any of the solver's own ideas. */
function assertObeys(plan, { serve, shelves, earliest, change_min = 10, step = 5, items }) {
  const seen = new Set();
  for (const p of plan.placed) {
    const item = items.find((i) => i.id === p.id);
    assert.ok(item, `${p.id} is one of the dishes`);
    assert.ok(!seen.has(p.id), `${p.id} is placed once`);
    seen.add(p.id);
    assert.ok(item.options.some((o) => o.temp_c === p.option.temp_c && o.minutes === p.option.minutes
      && o.rest_max_min === p.option.rest_max_min && Boolean(o.printed) === Boolean(p.option.printed)), `${p.id} uses a declared option`);
    assert.equal(p.end - p.start, p.option.minutes);
    assert.equal(p.rest, serve - p.end);
    assert.ok(p.rest >= 0 && p.rest <= p.option.rest_max_min, `${p.id} rests ${p.rest}, limit ${p.option.rest_max_min}`);
    assert.equal(p.rest % step, 0);
    assert.ok(p.start >= earliest, `${p.id} starts after the earliest time`);
    assert.ok(Number.isInteger(p.shelf) && p.shelf >= 0 && p.shelf < shelves, `${p.id} has a real shelf`);
  }
  assert.deepEqual([...plan.left_out].sort(), items.map((i) => i.id).filter((id) => !seen.has(id)).sort());
  let lastTemp = null;
  let lastMinute = -Infinity;
  for (let minute = earliest; minute < serve; minute += 1) {
    const inside = plan.placed.filter((p) => p.start <= minute && minute < p.end);
    if (!inside.length) continue;
    assert.equal(new Set(inside.map((p) => p.option.temp_c)).size, 1, `one temperature at minute ${minute}`);
    assert.equal(new Set(inside.map((p) => p.shelf)).size, inside.length, `one dish per shelf at minute ${minute}`);
    const temp = inside[0].option.temp_c;
    if (lastTemp !== null && temp !== lastTemp) assert.ok(minute - lastMinute - 1 >= change_min, `time to change at minute ${minute}`);
    const run = plan.temps.filter((t) => t.from <= minute && minute < t.to);
    assert.deepEqual(run.map((t) => t.temp_c), [temp], `temps covers minute ${minute}`);
    lastTemp = temp;
    lastMinute = minute;
  }
}

/** The four goals as numbers where bigger is better. */
function score(placed, serve) {
  return [
    placed.length,
    -placed.filter((p) => !p.option.printed).length,
    -placed.reduce((sum, p) => sum + (serve - p.end), 0),
    placed.length ? Math.min(...placed.map((p) => p.start)) : serve,
  ];
}

const compare = (a, b) => { for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };

/** Try every option at every time for every dish. */
function bruteForce({ serve, shelves, earliest, change_min, step, items }) {
  let best = score([], serve);
  const placed = [];
  const fits = (n) => placed.every((p) => p.option.temp_c === n.option.temp_c || n.start >= p.end + change_min || p.start >= n.end + change_min);
  const crowded = () => placed.some((p) => placed.filter((q) => q.start <= p.start && p.start < q.end).length > shelves);
  (function next(i) {
    if (i === items.length) {
      const s = score(placed, serve);
      if (compare(s, best) > 0) best = s;
      return;
    }
    next(i + 1);
    for (const option of items[i].options) {
      for (let rest = 0; rest <= option.rest_max_min; rest += step) {
        const end = serve - rest;
        const dish = { option, start: end - option.minutes, end };
        if (dish.start < earliest || !fits(dish)) continue;
        placed.push(dish);
        if (!crowded()) next(i + 1);
        placed.pop();
      }
    }
  }(0));
  return best;
}

test('the five sample records are valid Recipe Flex', () => {
  for (const { askable, ...flex } of SAMPLES) assert.deepEqual(validateFlex(flex), { ok: true, errors: [] }, flex.dish);
});

test('validateFlex names each problem', () => {
  const { askable, ...good } = tart;
  const broken = (change) => validateFlex({ ...structuredClone(good), ...change }).errors.join(' ');
  assert.match(broken({ flex_version: 2 }), /flex_version/);
  assert.match(broken({ dish: 'Onion Tart' }), /short id/);
  assert.match(broken({ url: 'allium' }), /web address/);
  assert.match(broken({ printed: undefined }), /printed is missing/);
  assert.match(broken({ printed: { temp_c: 200, minutes: 37, rest_max_min: 10 } }), /multiple of 5/);
  assert.match(broken({ bends: undefined }), /bends must be a list/);
  assert.match(broken({ bends: [good.printed] }), /same as printed/);
  assert.match(broken({ bends: [{ temp_c: 150, minutes: 60, rest_max_min: 10 }] }), /outside the limit/);
  assert.match(broken({ limit: { min_temp_c: 200, max_temp_c: 180, text: 'x' } }), /above/);
  for (const junk of [null, [], 'x', 3]) assert.equal(validateFlex(junk).ok, false);
});

test('one set of limits covers settings and texts', () => {
  const good = { temp_c: 180, minutes: 45, rest_max_min: 40 };
  assert.equal(isOption(good), true);
  for (const [key, bad] of [['temp_c', 95], ['temp_c', 300], ['temp_c', '180'], ['minutes', 3], ['minutes', 47], ['minutes', 605], ['rest_max_min', -1], ['rest_max_min', 200]]) {
    assert.equal(isOption({ ...good, [key]: bad }), false, `${key} ${bad}`);
  }
  for (const junk of [null, undefined, [], 'x']) assert.equal(isOption(junk), false);
  const { askable, ...record } = structuredClone(tart);
  const at = (over) => ({
    ...record, dish: 'a'.repeat(LIMITS.dish + over), name: 'n'.repeat(LIMITS.name + over), site: 's'.repeat(LIMITS.site + over),
    bends: [{ ...good, temp_c: 185, minutes: 600, rest_max_min: 175, note: 'x'.repeat(LIMITS.note + over) }], limit: { ...record.limit, text: 't'.repeat(LIMITS.note + over) },
  });
  assert.deepEqual(validateFlex(at(0)), { ok: true, errors: [] });
  assert.deepEqual(validateFlex(at(1)).errors.map((line) => line.split(' ')[0]), ['dish', 'name', 'site', 'bends[0].note', 'limit.text']);
  assert.match(validateFlex(at(1)).errors[0], /^dish has 101 characters\. Use 100 or fewer\.$/);
  // One Oven keeps the first 240 characters of an answer, so the longest one has to fit.
  assert.ok(canItBend(at(0), { temp_c: 185, rest_min: 180 }).says.length <= 240);
});

test('canItBend says yes, makes a counter offer, or says no', () => {
  const yes = canItBend(tart, { temp_c: 180, rest_min: 30 });
  assert.equal(yes.answer, 'yes');
  assert.deepEqual(yes.offer, { temp_c: 180, minutes: 45, rest_max_min: 40 });
  assert.equal(yes.says, 'Yes. 45 minutes at 180, and I can wait 40. Start it on a hot tray and the base stays crisp.');
  assert.equal(yes.note, 'Start it on a hot tray and the base stays crisp.');
  assert.deepEqual(yes.asked, { temp_c: 180, rest_min: 30 });

  const counter = canItBend(tart, { temp_c: 160, rest_min: 0 });
  assert.equal(counter.answer, 'counter');
  assert.match(counter.says, /^Not 160\. I can do 180 for 45 minutes/);
  const roots = canItBend({ ...tart, bends: [{ temp_c: 180, minutes: 55, rest_max_min: 20, note: 'They come out softer, with less crust.' }] }, { temp_c: 180, rest_min: 40 });
  assert.equal(roots.says, 'I cannot wait 40 minutes. I can do 180 for 55 minutes, and I can wait 20. They come out softer, with less crust.');
  assert.equal(roots.note, 'They come out softer, with less crust.');
  assert.match(canItBend(tart, { temp_c: 180, rest_min: 80 }).says, /^I cannot wait 80 minutes\. I can do 180/);
  assert.match(canItBend({ ...tart, printed: { ...tart.printed, rest_max_min: 0 } }, { temp_c: 200, rest_min: 1 }).says, /^I cannot wait 1 minute\./);

  // Nearest temperature among the options that wait long enough, before nearer ones that do not.
  assert.equal(canItBend(crumble, { temp_c: 200, rest_min: 60 }).offer.temp_c, 180);
  assert.equal(canItBend(rolls, { temp_c: 220, rest_min: 30 }).offer.temp_c, 180);
  assert.equal(canItBend(rolls, { temp_c: 220, rest_min: 40 }).offer.temp_c, 200);
  // The printed option is preferred when it already does the job.
  assert.equal(canItBend(crumble, { temp_c: 180, rest_min: 10 }).offer.rest_max_min, 15);
  assert.equal(canItBend(crumble, { temp_c: 180, rest_min: 20 }).offer.rest_max_min, 75);

  const no = canItBend({ ...tart, bends: [] }, { temp_c: 180, rest_min: 0 });
  assert.equal(no.answer, 'no');
  assert.deepEqual(no.offer, tart.printed);
  assert.equal(no.says, 'No. Under 180 the base goes soft.');
  assert.equal(no.note, '');
  assert.equal(canItBend(tart, { temp_c: 200, rest_min: 0 }).note, '', 'the printed setting has no note here');
  assert.equal(canItBend(rolls, { temp_c: 200, rest_min: 0 }).note, '', 'nor does a bend without one');
  for (const bad of [{}, { temp_c: 99 }, { temp_c: 180.5 }, { temp_c: 180, rest_min: -1 }, { temp_c: '180' }]) {
    assert.throws(() => canItBend(tart, bad), RangeError);
  }
});

test('canItBend only ever offers what the record declares', () => {
  const rand = random(11);
  for (let i = 0; i < 200; i += 1) {
    const flex = syntheticFlex(rand, i);
    const temp_c = 100 + Math.floor(rand() * 161);
    const rest_min = Math.floor(rand() * 181);
    const { offer, answer } = canItBend(flex, { temp_c, rest_min });
    assert.ok([flex.printed, ...flex.bends].some((o) => JSON.stringify(bare(o)) === JSON.stringify(offer)));
    assert.equal(answer === 'yes', offer.temp_c === temp_c && offer.rest_max_min >= rest_min);
  }
});

test('printedOf leaves the bends out', () => {
  assert.deepEqual(Object.keys(printedOf(tart)), ['dish', 'name', 'site', 'url', 'printed']);
});

test('the contract dinner: 2 of 5 as printed, 5 of 5 once the cooks are asked', async () => {
  const log = [];
  const result = await negotiate({ ...DINNER, items: itemsOf(SAMPLES), ask: askFrom(SAMPLES, log) });
  assert.equal(result.before.placed.length, 2);
  assert.equal(result.plan.placed.length, 5);
  assert.deepEqual(result.plan.left_out, []);
  assert.equal(result.plan.exact, true);
  assert.equal(result.questions, 4);
  assert.equal(log.length, 4);
  assert.ok(!log.some((q) => q.id === gratin.dish), 'nobody asks the site without an agent');
  assert.deepEqual(result.transcript.map((t) => t.placed_after), [3, 4, 4, 5]);
  assert.equal(result.plan.placed.find((p) => p.id === gratin.dish).option.printed, true);
  assertObeys(result.plan, { ...DINNER, items: SAMPLES.map((f) => ({ id: f.dish, options: optionsOf(f) })) });
});

test('the front page dinner is the same when the oven is free from 14:00', async () => {
  const result = await negotiate({ ...DINNER, earliest: 840, items: itemsOf(SAMPLES), ask: askFrom(SAMPLES) });
  assert.deepEqual([result.before.placed.length, result.plan.placed.length, result.questions], [2, 5, 4]);
});

test('jam puts every printed dish against dinner and lists the clashes', () => {
  const blocks = jam({ serve: 1140, items: SAMPLES.map((f) => ({ id: f.dish, options: optionsOf(f) })) });
  assert.ok(blocks.every((b) => b.end === 1140 && b.option.printed));
  assert.equal(blocks.find((b) => b.id === rolls.dish).clashes.length, 4);
  assert.deepEqual(blocks.find((b) => b.id === crumble.dish).clashes, ['pull-apart-rolls', 'onion-tart', 'roast-roots']);
});

test('solve keeps every limit on 400 random dinners', () => {
  const rand = random(3);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  for (let i = 0; i < 400; i += 1) {
    const problem = {
      serve: 1140,
      shelves: pick([1, 2, 3, 4]),
      earliest: pick([900, 960, 1020]),
      change_min: pick([0, 7, 10, 15]),
      items: Array.from({ length: 3 + Math.floor(rand() * 5) }, (_, n) => ({ id: `d${n}`, options: optionsOf(syntheticFlex(rand, n)) })),
    };
    const plan = solve(problem);
    assert.equal(plan.exact, true);
    assertObeys(plan, problem);
  }
});

test('solve agrees with brute force on 300 small dinners', () => {
  const rand = random(5);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const option = (printed) => ({ temp_c: pick([180, 200, 220]), minutes: pick([10, 20, 30, 40, 50]), rest_max_min: pick([0, 10, 20, 30, 50]), printed });
  for (let i = 0; i < 300; i += 1) {
    const problem = {
      serve: 600,
      shelves: pick([1, 2, 3]),
      earliest: pick([500, 520, 540]),
      change_min: pick([0, 5, 10, 20]),
      step: 10,
      items: Array.from({ length: pick([2, 3, 4]) }, (_, n) => ({ id: `d${n}`, options: [option(true), option(false)] })),
    };
    const plan = solve(problem);
    assertObeys(plan, problem);
    assert.deepEqual(score(plan.placed, problem.serve), bruteForce(problem), `case ${i}: ${JSON.stringify(problem)}`);
  }
});

test('solve is quick for a full dinner', () => {
  const rand = random(8);
  const times = [];
  for (let i = 0; i < 100; i += 1) {
    const items = Array.from({ length: 6 }, (_, n) => ({ id: `d${n}`, options: optionsOf(syntheticFlex(rand, n)) }));
    const from = performance.now();
    solve({ ...DINNER, items });
    times.push(performance.now() - from);
  }
  times.sort((a, b) => a - b);
  assert.ok(times[95] < 100, `95 in 100 under 100 ms, got ${times[95].toFixed(1)} ms`);
});

test('solve handles edges and refuses bad input', () => {
  assert.deepEqual(solve({ ...DINNER, items: [] }), { placed: [], left_out: [], temps: [], exact: true, nodes: 1 });
  const huge = { id: 'a', options: [{ temp_c: 180, minutes: 600, rest_max_min: 0, printed: true }] };
  assert.deepEqual(solve({ ...DINNER, items: [huge, { id: 'b', options: [] }] }).left_out, ['a', 'b']);
  assert.throws(() => solve({ ...DINNER, shelves: 0, items: [] }), /shelves/);
  assert.throws(() => solve({ ...DINNER, items: [huge, huge] }), /share the id/);
  const one = (option) => ({ ...DINNER, items: [{ id: 'mug', options: [{ temp_c: 180, minutes: 30, rest_max_min: 0, ...option }] }] });
  assert.throws(() => solve(one({ temp_c: 2001 })), /^TypeError: mug: temp_c must be a whole number from 1 to 2000 \(Celsius\)$/);
  assert.throws(() => solve(one({ minutes: undefined })), /mug: minutes must be a whole number from 1 to 1440/);
  assert.throws(() => solve(one({ rest_max_min: -5 })), /mug: rest_max_min must be a whole number from 0 to 1440/);
  assert.throws(() => solve({ ...one(), change_min: 500 }), /^TypeError: change_min must be a whole number from 0 to 240/);
  assert.equal(solve(one({ temp_c: 2000 })).placed.length, 1);
  assert.throws(() => canItBend(tart, { temp_c: 1000 }), /from 100 to 260/);
  const capped = solve({ ...DINNER, node_limit: 3, items: SAMPLES.map((f) => ({ id: f.dish, options: optionsOf(f) })) });
  assert.equal(capped.exact, false);
  assertObeys(capped, { ...DINNER, items: SAMPLES.map((f) => ({ id: f.dish, options: optionsOf(f) })) });
});

test('the kiln example fits all three loads once one potter bends', () => {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('../examples/shared-kiln.mjs', import.meta.url))], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^Made-up numbers/);
  assert.match(run.stdout, /2 of 3 loads/);
  assert.match(run.stdout, /3 of 3 loads/);
});

test('negotiate only plans with printed recipes and offers it received', async () => {
  const rand = random(21);
  for (let i = 0; i < 150; i += 1) {
    const list = Array.from({ length: 5 }, (_, n) => syntheticFlex(rand, n));
    const received = new Map(list.map((f) => [f.dish, []]));
    const asked = new Set();
    const result = await negotiate({
      ...DINNER,
      items: itemsOf(list),
      ask: async (id, q) => {
        const key = `${id} ${q.temp_c} ${q.rest_min}`;
        assert.ok(!asked.has(key), `asked twice: ${key}`);
        asked.add(key);
        const flex = list.find((f) => f.dish === id);
        assert.ok(flex.askable, `${id} has nobody to ask`);
        const answer = canItBend(flex, q);
        received.get(id).push({ ...answer.offer, printed: false });
        return answer;
      },
    });
    assertObeys(result.plan, {
      ...DINNER,
      items: list.map((f) => ({ id: f.dish, options: [{ ...bare(f.printed), printed: true }, ...received.get(f.dish)] })),
    });
    assert.ok(result.plan.placed.length >= result.before.placed.length);
    assert.ok(result.questions <= 12);
  }
});

test('negotiate carries on when a site is silent or talks nonsense', async () => {
  const events = [];
  const honest = askFrom(SAMPLES);
  const run = (replies) => negotiate({
    ...DINNER,
    items: itemsOf(SAMPLES),
    on_event: async (e) => { events.push(e.type); },
    ask: async (id, q) => (replies[id] ? replies[id]() : honest(id, q)),
  });
  const offline = () => { throw new Error('offline'); };
  const nonsense = () => ({ answer: 'yes', offer: { temp_c: 'hot' } });

  for (const [reply, reason] of [[offline, 'offline'], [nonsense, 'The reply was not a Recipe Flex answer.']]) {
    events.length = 0;
    const result = await run({ 'onion-tart': reply });
    const tarts = result.transcript.filter((t) => t.id === 'onion-tart');
    assert.deepEqual(tarts.map((t) => [t.answer, t.reason]), [[null, reason]], 'one try, then it is left alone');
    assert.ok(result.transcript.some((t) => t.answer), 'the others are still asked');
    assert.equal(result.plan.placed.length, 4);
    assert.deepEqual(result.offers['onion-tart'], []);
    assert.equal(events[0], 'plan');
    assert.equal(events.at(-1), 'done');
    assert.equal(events.filter((t) => t === 'question').length, result.questions);
    assert.equal(events.filter((t) => t === 'silent').length, 1);
  }

  const nobody = await run(Object.fromEntries(SAMPLES.map((f) => [f.dish, offline])));
  assert.deepEqual(nobody.plan, nobody.before);
});

test('negotiate uses offers it already has, and asks nothing when all fits', async () => {
  const known = Object.fromEntries(SAMPLES.map((f) => [f.dish, f.bends]));
  const never = async () => { throw new Error('should not ask'); };
  const again = await negotiate({ ...DINNER, items: itemsOf(SAMPLES), known, ask: never });
  assert.equal(again.questions, 0);
  assert.equal(again.plan.placed.length, 5);
  assert.equal(again.before.placed.length, 2);
  const one = await negotiate({ ...DINNER, items: itemsOf([tart]), ask: never });
  assert.equal(one.questions, 0);
  const capped = await negotiate({ ...DINNER, items: itemsOf(SAMPLES), ask: askFrom(SAMPLES), max_questions: 1 });
  assert.equal(capped.questions, 1);
});

test('the evaluation is repeatable', async () => {
  const strip = ({ times, ...rest }) => rest;
  assert.deepEqual(strip(await evaluate({ dinners: 15, seed: 4 })), strip(await evaluate({ dinners: 15, seed: 4 })));
});
