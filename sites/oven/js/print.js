// The fridge plan: the finished plan as clock times, for paper or a calendar.
import { face } from "./oven-view.js";
import { fromClock } from "./board.js";

/** Turn board state into steps: [{at, text}] in time order. Uses the plan only, adds no advice. */
export function fridgeSteps(state) {
  const plan = state.plan || state.before;
  const serve = fromClock(state.serve);
  const steps = [];
  plan.temps.forEach((part, i) => steps.push({ at: part.from, order: 1, text: i ? `Turn the oven to ${part.temp_c}°.` : `Oven ready at ${part.temp_c}°.` }));
  for (const entry of plan.placed) {
    steps.push({ at: entry.start, order: 2, text: `${entry.name} in, shelf ${entry.shelf + 1}, for ${entry.option.minutes} min.` });
    const rest = serve - entry.end;
    steps.push({ at: entry.end, order: 0, text: `${entry.name} out.${rest ? ` It waits ${rest} min.` : ""}` });
  }
  steps.push({ at: serve, order: 3, text: "Dinner." });
  return steps.sort((a, b) => a.at - b.at || a.order - b.order);
}

/** Same steps, one line per moment. */
export function fridgeLines(state) {
  const lines = [];
  for (const step of fridgeSteps(state)) {
    if (lines.at(-1)?.at === step.at) lines.at(-1).text += ` ${step.text}`;
    else lines.push({ at: step.at, text: step.text });
  }
  return lines.map(line => ({ ...line, clock: face(line.at) }));
}

const escape = text => text.replace(/([\\;,])/g, "\\$1").replace(/\n/g, "\\n");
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

/** An .ics file with one reminder per moment, on `day` (local time, no time zone). */
export function toIcs(state, day = new Date()) {
  const pad = n => String(n).padStart(2, "0");
  const date = `${day.getFullYear()}${pad(day.getMonth() + 1)}${pad(day.getDate())}`;
  const stamp = `${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}`;
  const time = minutes => `${date}T${pad(Math.floor(minutes / 60))}${pad(minutes % 60)}00`;
  const events = fridgeLines(state).flatMap((line, i) => [
    "BEGIN:VEVENT", `UID:${stamp}-${i}@one-oven`, `DTSTAMP:${stamp}`, `DTSTART:${time(line.at)}`, "DURATION:PT5M",
    `SUMMARY:${escape(line.text)}`, "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:PT0M", `DESCRIPTION:${escape(line.text)}`, "END:VALARM", "END:VEVENT",
  ]);
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//One Oven//Fridge plan//EN", "CALSCALE:GREGORIAN", ...events, "END:VCALENDAR", ""].map(fold).join("\r\n");
}

export function downloadIcs(state) {
  const url = URL.createObjectURL(new Blob([toIcs(state)], { type: "text/calendar" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: "one-oven-plan.ics" });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
