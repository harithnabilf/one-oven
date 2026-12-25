// The fridge plan: the finished plan as clock times, for paper or a calendar.
// It uses the plan and the recipe sites' own notes only, and adds no advice of its own.
import { face } from "./oven-view.js";
import { degrees, fromClock } from "./board.js";

/** A name in another writing direction must not turn the rest of its line around. */
const whole = name => (/^[\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]*$/u.test(name) ? name : `\u2068${name}\u2069`);
/** A note about keeping or serving the dish belongs where it comes out. Any other note belongs where it goes in. */
const isForLater = note => /\b(cover(ed)?|foil|towel|warm|wait|rest|serve[ds]?|serving|reheat|cool|table)\b/i.test(note);
const sentence = text => (!text || /[.!?…]$/.test(text) ? text : `${text}.`);

/** The plan as steps in time order: [{at, order, text}]. `at` is minutes from midnight. */
export function fridgeSteps(state, unit = "C") {
  const plan = state.plan || state.before;
  const serve = fromClock(state.serve);
  const steps = [];
  const at = (minutes, order, ...text) => steps.push({ at: minutes, order, text: text.filter(Boolean).join(" ") });
  plan.temps.forEach((part, i) => {
    // The oven is turned when the last dish at the old temperature comes out, so it has the whole gap to change.
    if (i) at(plan.temps[i - 1].to, 1, `Turn the oven to ${degrees(part.temp_c, unit)}.`);
    at(part.from, 2, `Oven at ${degrees(part.temp_c, unit)}.`);
  });
  for (const entry of plan.placed) {
    const note = sentence(entry.note || "");
    const wait = serve - entry.end;
    at(entry.start, 3, `${whole(entry.name)} in, shelf ${entry.shelf + 1}, for ${entry.option.minutes} min.`, isForLater(note) ? "" : note);
    at(entry.end, 0, `${whole(entry.name)} out.`, wait ? `It waits ${wait} min.` : "", isForLater(note) ? note : "");
  }
  at(serve, 4, "Dinner.");
  return steps.sort((a, b) => a.at - b.at || a.order - b.order);
}

/**
 * The plan as lines for paper, one per moment: [{at, clock, text}]. The first line says to
 * heat the oven. It gives no time for that, because nobody here knows how long yours takes.
 */
export function planSteps(state, unit = "C") {
  const lines = [];
  for (const step of fridgeSteps(state, unit)) {
    if (lines.at(-1)?.at === step.at) lines.at(-1).text += ` ${step.text}`;
    else lines.push({ at: step.at, clock: face(step.at), text: step.text });
  }
  const [first] = (state.plan || state.before).temps;
  if (first) lines.unshift({ at: first.from, clock: `Before ${face(first.from)}`, text: `Heat the oven to ${degrees(first.temp_c, unit)}. Allow the time your oven needs.`, before: true });
  return lines;
}
/** The older name of planSteps(). */
export const fridgeLines = planSteps;

/** The day the calendar file is for: today, or tomorrow when the first step has passed. */
export function calendarDate(state, now = new Date()) {
  const passed = now.getHours() * 60 + now.getMinutes() >= planSteps(state)[0].at;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + (passed ? 1 : 0));
}

const escape = text => text.replace(/([\\;,])/g, "\\$1").replace(/\r?\n/g, "\\n");
/** iCalendar lines are at most 75 bytes; long ones continue after a space. */
const fold = line => {
  const bytes = new TextEncoder();
  const out = [];
  let part = "";
  for (const char of line) {
    if (bytes.encode(part + char).length > (out.length ? 74 : 75)) { out.push(part); part = ""; }
    part += char;
  }
  return [...out, part].join("\r\n ");
};

/**
 * An .ics file with one reminder per moment on `day` (local time, no time zone). Heating the
 * oven is a note for the whole day, so that no start time is made up for it.
 */
export function toIcs(state, unit = "C", day = calendarDate(state)) {
  const pad = n => String(n).padStart(2, "0");
  const dateOf = date => `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const next = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, "");
  const time = minutes => `${dateOf(day)}T${pad(Math.floor(minutes / 60))}${pad(minutes % 60)}00`;
  const events = planSteps(state, unit).flatMap((line, i) => {
    const words = escape(line.before ? `${line.clock}: ${line.text[0].toLowerCase()}${line.text.slice(1)}` : line.text);
    const when = line.before
      ? [`DTSTART;VALUE=DATE:${dateOf(day)}`, `DTEND;VALUE=DATE:${dateOf(next)}`]
      : [`DTSTART:${time(line.at)}`, "DURATION:PT5M"];
    const alarm = line.before ? [] : ["BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:PT0M", `DESCRIPTION:${words}`, "END:VALARM"];
    return ["BEGIN:VEVENT", `UID:${stamp}-${i}@one-oven`, `DTSTAMP:${stamp}`, ...when, `SUMMARY:${words}`, ...alarm, "END:VEVENT"];
  });
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//One Oven//Fridge plan//EN", "CALSCALE:GREGORIAN", ...events, "END:VCALENDAR", ""].map(fold).join("\r\n");
}

export function downloadIcs(state, unit = "C") {
  const url = URL.createObjectURL(new Blob([toIcs(state, unit)], { type: "text/calendar" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: "one-oven-plan.ics" });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
