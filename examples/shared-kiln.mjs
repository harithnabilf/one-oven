// Three potters, one kiln. The same solver, with no food in it.
//
//   node examples/shared-kiln.mjs
//
// MADE-UP NUMBERS, for showing the solver only. Do not fire a kiln from them.
import { solve } from "../kit/solve.mjs";

const HOUR = 60;
const load = (temp_c, hours, waitHours, printed) => ({ temp_c, minutes: hours * HOUR, rest_max_min: waitHours * HOUR, printed });

// First the firing each potter asked for, then any other firing they said is fine.
// Both 1000 C firings take six hours, so those two loads go in and come out together.
const loads = [
  { id: "Ana's tiles", options: [load(1000, 6, 12, true)] },
  { id: "Ben's bowls", options: [load(1100, 5, 12, true), load(1000, 6, 12, false)] },
  { id: "Chi's mugs", options: [load(1220, 6, 12, true)] },
];
const kiln = {
  earliest: 6 * HOUR, // free from 06:00
  serve: 22 * HOUR, // everything is collected at 22:00
  shelves: 2, // two loads fit at once, if they want the same temperature
  change_min: 3 * HOUR, // the kiln cools and is packed again between two temperatures
};

const clock = (minutes) => `${String(Math.floor(minutes / HOUR)).padStart(2, "0")}:${String(minutes % HOUR).padStart(2, "0")}`;

/** Print one plan, first firing first. */
function show(title, items) {
  const plan = solve({ ...kiln, items });
  console.log(`\n${title}: ${plan.placed.length} of ${items.length} loads done by ${clock(kiln.serve)}`);
  for (const { id, option, start, end } of plan.placed) console.log(`  ${clock(start)} to ${clock(end)}  ${option.temp_c} C  ${id}`);
  for (const id of plan.left_out) console.log(`  no room for ${id}`);
}

console.log("Made-up numbers, for showing the solver only.");
show("As each potter asked", loads.map(({ id, options }) => ({ id, options: options.slice(0, 1) })));
show("With the other firing Ben allows", loads);
