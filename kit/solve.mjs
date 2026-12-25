/**
 * One Oven solver. Browser safe, no dependencies.
 *
 * One cavity, one temperature at a time, `change_min` empty minutes between two
 * temperatures, at most `shelves` dishes at once. The solver only ever picks from the
 * options it is given. It never makes up a temperature or a time. Nothing here is about
 * food: anything that holds one setting at a time, such as a kiln, can be planned.
 *
 * How the search works. Time is counted backwards from dinner, so a dish's `rest` is its
 * position. Every goal gets better (or stays equal) when a dish moves closer to dinner, so
 * some best plan has every dish pushed as late as it will go. Such a plan can be rebuilt
 * by adding dishes in order of rest, each at the first place it fits. The search walks
 * through those orders, with one option per dish, and cuts a branch when even the kindest
 * future for the dishes still to come cannot beat the best plan so far. Shelves are
 * interchangeable, so they are only counted in the search and handed out at the end.
 */

const DEFAULT_NODE_LIMIT = 300000;

/**
 * @typedef {{temp_c:number, minutes:number, rest_max_min:number, printed?:boolean}} Option
 * @typedef {{id:string, option:Option, start:number, end:number, rest:number, shelf:number}} Placed
 *   `shelf` counts from 0. Times are minutes from midnight.
 * @typedef {{placed:Placed[], left_out:string[], temps:{from:number,to:number,temp_c:number}[],
 *   exact:boolean, nodes:number}} Plan
 */

/**
 * Find the best plan. Goals in order: most dishes placed, fewest options that are not
 * `printed: true`, least total rest, latest first start.
 *
 * @param {object} problem
 * @param {number} problem.serve minutes from midnight (19:00 is 1140)
 * @param {number} problem.shelves how many dishes fit at once
 * @param {number} problem.earliest no dish starts before this
 * @param {number} [problem.change_min] empty minutes between two temperatures
 * @param {number} [problem.step] dishes come out on this grid, counted back from `serve`
 * @param {{id:string, options:Option[]}[]} problem.items
 * @param {number} [problem.node_limit] give up proving after this many search nodes
 * @returns {Plan} `exact` is false when the node limit was hit: the plan is still valid
 */
export function solve({ serve, shelves, earliest, change_min = 10, step = 5, items, node_limit = DEFAULT_NODE_LIMIT }) {
  checkProblem({ serve, shelves, earliest, change_min, step, items });
  const horizon = serve - earliest;
  const temps = [...new Set(items.flatMap((item) => item.options.map((o) => o.temp_c)))];
  const dishes = items.map((item) => usefulOptions(item.options, horizon).map((option) => ({
    option,
    temp: temps.indexOf(option.temp_c),
    minutes: option.minutes,
    rest: option.rest_max_min,
    bend: option.printed === true ? 0 : 1,
  })));

  const n = dishes.length;
  const used = new Array(n).fill(false);
  // The dishes placed so far, in order of rest.
  const stack = [];
  const seen = new Map();
  let best = { count: 0, bends: 0, rest: 0, longest: 0, stack: [] };
  let nodes = 0;
  let exact = true;

  /** The smallest rest at which a dish at this temperature fits after the ones placed. */
  function firstFit(temp, from) {
    let at = from;
    for (const p of stack) if (p.temp !== temp && p.out + change_min > at) at = p.out + change_min;
    const busy = [];
    for (const p of stack) if (p.temp === temp && p.out > at) busy.push(p.out);
    if (busy.length >= shelves) {
      busy.sort((a, b) => a - b);
      at = busy[busy.length - shelves];
    }
    return Math.ceil(at / step) * step;
  }

  function search(count, bends, rest, longest, lastRest, lastIndex) {
    if (nodes >= node_limit) { exact = false; return; }
    nodes += 1;
    if (better(count, bends, rest, longest, best)) best = { count, bends, rest, longest, stack: stack.slice() };
    if (count === n) return;

    const fit = temps.map((_, temp) => firstFit(temp, lastRest));
    // Bound: give every waiting dish its own best case and see if that could win.
    let more = 0;
    let bendsAtLeast = bends;
    let restAtLeast = rest;
    let longestAtLeast = longest;
    const moves = [];
    for (let i = 0; i < n; i += 1) {
      if (used[i]) continue;
      let minBend = 2;
      let minRest = Infinity;
      let minOut = Infinity;
      for (const choice of dishes[i]) {
        const at = fit[choice.temp];
        const out = at + choice.minutes;
        if (at > choice.rest || out > horizon) continue;
        if (choice.bend < minBend) minBend = choice.bend;
        if (at < minRest) minRest = at;
        if (out < minOut) minOut = out;
        // Two dishes with the same rest are only tried in one order.
        if (at > lastRest || i > lastIndex) moves.push({ i, choice, at, out });
      }
      if (minBend === 2) continue;
      more += 1;
      bendsAtLeast += minBend;
      restAtLeast += minRest;
      if (minOut > longestAtLeast) longestAtLeast = minOut;
    }
    if (count + more < best.count) return;
    if (count + more === best.count && !better(best.count, bendsAtLeast, restAtLeast, longestAtLeast, best)) return;

    // The same dishes placed another way can leave the oven in the same state. Only the
    // best way into a state is worth following.
    if (n > 4) {
      const key = stateKey(used, stack, lastRest, lastIndex, fit);
      const before = seen.get(key);
      if (before && !better(count, bends, rest, longest, before)) return;
      seen.set(key, { count, bends, rest, longest });
    }

    moves.sort((a, b) => a.choice.bend - b.choice.bend || a.at - b.at || a.choice.rest - b.choice.rest || a.i - b.i);
    for (const move of moves) {
      used[move.i] = true;
      stack.push({ i: move.i, temp: move.choice.temp, at: move.at, out: move.out, option: move.choice.option });
      search(count + 1, bends + move.choice.bend, rest + move.at, Math.max(longest, move.out), move.at, move.i);
      stack.pop();
      used[move.i] = false;
      if (!exact) return;
    }
  }

  search(0, 0, 0, 0, 0, -1);

  const placed = giveShelves(best.stack.map((p) => ({
    id: items[p.i].id,
    option: p.option,
    start: serve - p.out,
    end: serve - p.at,
    rest: p.at,
    shelf: 0,
  })));
  const done = new Set(best.stack.map((p) => p.i));
  return {
    placed,
    left_out: items.filter((_, i) => !done.has(i)).map((item) => item.id),
    temps: ribbon(placed),
    exact,
    nodes,
  };
}

/**
 * Every dish at its printed time, coming out at `serve`: what the recipes ask for if nobody
 * talks to anybody. A clash is two dishes in the oven together at two temperatures.
 *
 * @param {{serve:number, items:{id:string, options?:Option[], printed?:Option}[]}} input
 * @returns {{id:string, start:number, end:number, option:Option, clashes:string[]}[]}
 */
export function jam({ serve, items }) {
  const wanted = items.map((item) => {
    const option = item.printed ?? item.options.find((o) => o.printed === true) ?? item.options[0];
    return { id: item.id, start: serve - option.minutes, end: serve, option };
  });
  return wanted.map((dish) => ({
    ...dish,
    clashes: wanted.filter((other) => other !== dish && other.option.temp_c !== dish.option.temp_c).map((other) => other.id),
  }));
}

/** True when (count, bends, rest, longest) beats `other`. `longest` is first start, counted back. */
function better(count, bends, rest, longest, other) {
  if (count !== other.count) return count > other.count;
  if (bends !== other.bends) return bends < other.bends;
  if (rest !== other.rest) return rest < other.rest;
  return longest < other.longest;
}

/** Drop options that cannot fit at all, and options another one beats on every count. */
function usefulOptions(options, horizon) {
  const fits = options.filter((o) => o.minutes <= horizon);
  const cost = (o) => (o.printed === true ? 0 : 1);
  return fits.filter((o, i) => !fits.some((p, j) => {
    if (i === j || p.temp_c !== o.temp_c) return false;
    if (p.minutes > o.minutes || p.rest_max_min < o.rest_max_min || cost(p) > cost(o)) return false;
    const same = p.minutes === o.minutes && p.rest_max_min === o.rest_max_min && cost(p) === cost(o);
    return !same || j < i;
  }));
}

/** Everything about the oven that later dishes can feel. */
function stateKey(used, stack, lastRest, lastIndex, fit) {
  let key = '';
  for (const u of used) key += u ? 1 : 0;
  key += `|${lastRest}|${lastIndex}|${fit.join(',')}|`;
  const busy = stack.filter((p) => p.out > lastRest).map((p) => p.temp * 10000 + p.out).sort((a, b) => a - b);
  return key + busy.join(',');
}

/** Sort by start and give each dish the first free shelf, counted from 0. */
function giveShelves(placed) {
  placed.sort((a, b) => a.start - b.start || b.end - a.end || (a.id < b.id ? -1 : 1));
  const freeAt = [];
  for (const dish of placed) {
    let shelf = freeAt.findIndex((end) => end <= dish.start);
    if (shelf === -1) shelf = freeAt.length;
    freeAt[shelf] = dish.end;
    dish.shelf = shelf;
  }
  return placed;
}

/** The oven's temperature over time: one entry per run of dishes at the same temperature. */
function ribbon(placed) {
  const runs = [];
  for (const { start, end, option } of placed) {
    const last = runs[runs.length - 1];
    if (last && last.temp_c === option.temp_c) last.to = Math.max(last.to, end);
    else runs.push({ from: start, to: end, temp_c: option.temp_c });
  }
  return runs;
}

/** The whole numbers each field of a problem may hold. */
const LIMITS = {
  serve: [0, 2880, ' (minutes from midnight)'],
  earliest: [0, 2880, ' (minutes from midnight)'],
  shelves: [1, 12, ''],
  change_min: [0, 240, ' (minutes)'],
  step: [1, 60, ' (minutes)'],
  temp_c: [1, 2000, ' (Celsius)'],
  minutes: [1, 1440, ''],
  rest_max_min: [0, 1440, ' (minutes)'],
};

/** Bad input gets a plain error, because other sites can call this through the bridge. */
function checkProblem({ items, ...oven }) {
  const check = (source, field, where = '') => {
    const [low, high, unit] = LIMITS[field];
    const value = source?.[field];
    if (Number.isInteger(value) && value >= low && value <= high) return;
    throw new TypeError(`${where}${field} must be a whole number from ${low} to ${high}${unit}`);
  };
  for (const field of ['serve', 'earliest', 'shelves', 'change_min', 'step']) check(oven, field);
  if (!Array.isArray(items) || items.length > 12) throw new TypeError('items must be a list of at most 12 dishes');
  const ids = new Set();
  for (const item of items) {
    if (!item || typeof item.id !== 'string' || !item.id) throw new TypeError('every dish needs an id');
    if (ids.has(item.id)) throw new TypeError(`two dishes share the id ${item.id}`);
    ids.add(item.id);
    if (!Array.isArray(item.options) || item.options.length > 40) throw new TypeError(`${item.id} needs a list of at most 40 options`);
    for (const option of item.options) {
      for (const field of ['temp_c', 'minutes', 'rest_max_min']) check(option, field, `${item.id}: `);
    }
  }
}
