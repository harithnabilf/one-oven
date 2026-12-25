/**
 * The negotiation: find out which questions are worth asking, ask them one at a time, and
 * plan the oven from the answers. Browser safe, no dependencies.
 *
 * Asking every recipe about every temperature would send far more than it needs to other
 * people's sites. So before each question the page imagines the kindest answers it could
 * still get and plans with those. If even that plan fits no more dishes, there is nothing
 * left worth asking. If it does, the page asks about one thing that plan depends on.
 *
 * The imagined options only choose questions. They never reach the plan: a plan is made
 * from printed recipes and from offers a recipe site really sent.
 */

import { isOption } from './flex.mjs';
import { solve } from './solve.mjs';

/** The longest wait the page will imagine, in minutes. */
export const LONGEST_REST = 90;

/**
 * @param {object} input
 * @param {number} input.serve minutes from midnight
 * @param {number} input.shelves
 * @param {number} input.earliest
 * @param {number} [input.change_min]
 * @param {{id:string, printed:object, askable:boolean}[]} input.items
 * @param {Record<string, object[]>} [input.known] offers received earlier, by dish
 * @param {{id:string, question:object, answer:object|null}[]} [input.history] questions asked
 *   earlier, with their answers, such as an earlier `transcript`. A question that is in here
 *   with an answer is never asked again. One without an answer may be.
 * @param {(id:string, question:{temp_c:number, rest_min:number}) => Promise<object>} input.ask
 *   returns a Recipe Flex answer. If it throws, that dish counts as silent.
 * @param {(event:object) => unknown} [input.on_event] awaited, so a page can animate. Types:
 *   plan {plan, first}, question {id, question}, answer {id, question, answer},
 *   silent {id, question, reason}, done {plan, before, questions, transcript, offers}
 * @param {number} [input.max_questions]
 * @param {AbortSignal} [input.signal] stops the questions. The plan then uses what is known.
 * @returns {Promise<{plan:object, before:object, transcript:object[], offers:Record<string, object[]>, questions:number}>}
 *   `before` uses printed recipes only. `placed_after` in the transcript is the number of
 *   dishes that fit after that answer. A silent dish has `answer: null` and a `reason`.
 */
export async function negotiate({
  serve, shelves, earliest, change_min = 10, items, known = {}, history = [], ask, on_event = () => {}, max_questions = 12, signal,
}) {
  const oven = { serve, shelves, earliest, change_min };
  const dishes = remember({ items, known, history });

  const planNow = () => solve({ ...oven, items: dishes.map((dish) => ({ id: dish.id, options: [dish.printed, ...dish.offers] })) });
  const before = solve({ ...oven, items: dishes.map((dish) => ({ id: dish.id, options: [dish.printed] })) });
  let plan = planNow();
  await on_event({ type: 'plan', plan, first: true });

  const transcript = [];
  while (plan.left_out.length > 0 && transcript.length < max_questions && !signal?.aborted) {
    const next = nextQuestion({ oven, dishes, plan });
    if (!next) break;
    const { dish, question } = next;
    dish.asked += 1;
    dish.settled.add(keyOf(question));
    await on_event({ type: 'question', id: dish.id, question });

    let answer = null;
    let reason = '';
    try {
      answer = await ask(dish.id, { ...question });
      if (!isOption(answer?.offer) || !['yes', 'counter', 'no'].includes(answer.answer)) {
        answer = null;
        reason = 'The reply was not a Recipe Flex answer.';
      }
    } catch (error) {
      reason = error?.message || 'No reply.';
    }

    if (answer) {
      learn(dish, question, answer);
      await on_event({ type: 'answer', id: dish.id, question, answer });
    } else {
      dish.open = false;
      await on_event({ type: 'silent', id: dish.id, question, reason });
    }
    plan = planNow();
    transcript.push({ id: dish.id, question, answer, placed_after: plan.placed.length, ...(answer ? {} : { reason }) });
    await on_event({ type: 'plan', plan, first: false });
  }

  const offers = Object.fromEntries(dishes.map((dish) => [dish.id, dish.offers]));
  const result = { plan, before, transcript, offers, questions: transcript.length };
  await on_event({ type: 'done', ...result });
  return result;
}

/**
 * The next question worth asking, without asking it. Null means that no answer could fit
 * another dish in: either everything fits, or what is known already rules the rest out.
 *
 * @param {object} input the same fields as negotiate(), without `ask`
 * @returns {{id:string, question:{temp_c:number, rest_min:number}}|null}
 */
export function worthAsking({ serve, shelves, earliest, change_min = 10, items, known = {}, history = [] }) {
  const oven = { serve, shelves, earliest, change_min };
  const dishes = remember({ items, known, history });
  const plan = solve({ ...oven, items: dishes.map((dish) => ({ id: dish.id, options: [dish.printed, ...dish.offers] })) });
  const next = plan.left_out.length ? nextQuestion({ oven, dishes, plan }) : null;
  return next && { id: next.dish.id, question: next.question };
}

/** Everything known about each dish: its printed recipe, its offers and its earlier answers. */
function remember({ items, known, history }) {
  const dishes = items.map((item) => ({
    id: item.id,
    printed: { ...bare(item.printed), printed: true },
    offers: [],
    open: item.askable === true,
    asked: 0,
    settled: new Set(), // questions already asked, so none is sent twice
    refusals: [], // what its answers ruled out, see learn()
  }));
  // hasOwn, because a dish may be called "constructor".
  for (const dish of dishes) if (Object.hasOwn(known, dish.id)) for (const offer of known[dish.id]) addOffer(dish, offer);
  for (const { id, question, answer } of history) {
    const dish = dishes.find((one) => one.id === id);
    if (!dish || !question || !isOption(answer?.offer)) continue;
    dish.asked += 1;
    dish.settled.add(keyOf(question));
    learn(dish, question, answer);
  }
  return dishes;
}

function keyOf({ temp_c, rest_min }) {
  return `${temp_c}/${rest_min}`;
}

/**
 * One question the kindest possible plan depends on, or null when even that plan fits no
 * more dishes than the real one. The cook asked least so far goes first, and among those
 * the longest wait. Of the orders tried on random dinners, this was among the best at
 * keeping dishes and questions down.
 */
function nextQuestion({ oven, dishes, plan }) {
  const temps = [...new Set(dishes.flatMap((dish) => [dish.printed, ...dish.offers].map((o) => o.temp_c)))];
  const hopeful = solve({
    ...oven,
    items: dishes.map((dish) => ({
      id: dish.id,
      // Here `printed` means "costs no question", so the solver looks for the plan that
      // needs the fewest new answers.
      options: [
        ...[dish.printed, ...dish.offers].map((option) => ({ ...bare(option), printed: true })),
        ...imagined(dish, temps),
      ],
    })),
  });
  if (hopeful.placed.length <= plan.placed.length) return null;
  const [next] = dishes
    .map((dish) => ({ dish, placed: hopeful.placed.find((p) => p.id === dish.id) }))
    .filter(({ placed }) => placed && !placed.option.printed)
    .map(({ dish, placed }) => ({ dish, question: { temp_c: placed.option.temp_c, rest_min: placed.rest } }))
    .filter(({ dish, question }) => !dish.settled.has(keyOf(question)))
    .sort((a, b) => a.dish.asked - b.dish.asked || b.question.rest_min - a.question.rest_min);
  return next ?? null;
}

/**
 * The kindest answers a dish could still give, one per temperature already on the board.
 * A dish that is not askable, or has said it does not bend, gets none.
 */
function imagined(dish, temps) {
  if (!dish.open) return [];
  const options = [];
  for (const temp_c of temps) {
    const longest = Math.min(LONGEST_REST, ...dish.refusals
      .filter((r) => Math.abs(temp_c - r.temp_c) < r.within)
      .map((r) => r.from - 5));
    const patient = [dish.printed, ...dish.offers]
      .filter((option) => option.temp_c === temp_c)
      .sort((a, b) => b.rest_max_min - a.rest_max_min || a.minutes - b.minutes)[0];
    // Already told about this temperature: only a longer wait would be news.
    if (longest < 0 || (patient && patient.rest_max_min >= longest)) continue;
    options.push({
      temp_c,
      minutes: patient ? patient.minutes : hopefulMinutes(dish.printed, temp_c),
      rest_max_min: longest,
      printed: false,
    });
  }
  return options;
}

/**
 * The shortest bake worth hoping for: the printed time, or less in a hotter oven. The scale
 * (heat above 100C) is a guess that only decides what to ask. No plan ever uses it.
 */
function hopefulMinutes(printed, temp_c) {
  if (temp_c <= printed.temp_c || printed.temp_c <= 100) return printed.minutes;
  const scaled = (printed.minutes * (printed.temp_c - 100)) / (temp_c - 100);
  return Math.max(5, Math.floor(scaled / 5) * 5);
}

/**
 * Take in an answer: keep the offer, and note what the answer rules out.
 *
 * A Recipe Flex counter offer is the nearest temperature that waits long enough, or, if
 * nothing in the recipe waits that long, the nearest temperature at its longest wait. So a
 * counter also says what the recipe does not have, and those questions need not be asked.
 * Each refusal reads: nothing within `within` degrees of `temp_c` waits `from` minutes.
 */
function learn(dish, { temp_c, rest_min }, { answer, offer }) {
  // "no" means the recipe has nothing but its printed option, whatever offer came with it.
  if (answer === 'no') {
    dish.open = false;
    dish.offers = [];
    return;
  }
  addOffer(dish, offer);
  const waits = offer.rest_max_min >= rest_min;
  if (answer === 'yes' && offer.temp_c === temp_c && waits) return;
  const distance = Math.abs(offer.temp_c - temp_c);
  dish.refusals.push({ temp_c, within: Math.max(1, distance), from: rest_min });
  if (!waits) {
    dish.refusals.push(
      { temp_c, within: Infinity, from: rest_min },
      { temp_c, within: distance, from: 0 },
      { temp_c: offer.temp_c, within: 1, from: offer.rest_max_min + 5 },
    );
  }
}

function addOffer(dish, offer) {
  const option = bare(offer);
  const same = (o) => o.temp_c === option.temp_c && o.minutes === option.minutes && o.rest_max_min === option.rest_max_min;
  if (!same(dish.printed) && !dish.offers.some(same)) dish.offers.push({ ...option, printed: false });
}

function bare({ temp_c, minutes, rest_max_min }) {
  return { temp_c, minutes, rest_max_min };
}
