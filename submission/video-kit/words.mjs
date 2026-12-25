// The script, in one place: what is on screen, when, and the exact words.
// record.mjs holds every scene to these end times, so the footage and the words always match.
//
//   node submission/video-kit/words.mjs     writes SCRIPT.md and captions.srt again

import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** How many agents the script says the oven's network has. record.mjs checks it against the file. */
export const AGENTS = { count: 2, word: "two" };

/** Each line is [second it starts, second its caption goes away, the words]. */
export const SCENES = [
  {
    id: "jam", start: 0, end: 13.5,
    screen: "The oven, jammed. The counter says 2 of 5.",
    lines: [
      [0.5, 2.3, "This is one oven."],
      [2.5, 5.2, "Five dishes, from five recipe sites."],
      [5.5, 7.4, "Dinner is at seven."],
      [7.7, 10.4, "They want three different temperatures."],
      [10.6, 13.3, "So only two of five can be ready."],
    ],
  },
  {
    id: "ask", start: 13.5, end: 24,
    screen: "Ask the cooks is pressed. The permission sheet opens. Allow all is pressed.",
    lines: [
      [13.8, 15.9, "I press Ask the cooks."],
      [16.1, 18, "Nothing is sent yet."],
      [18.2, 22.1, "I can see who it asks, and what it asks."],
      [22.3, 23.8, "I allow it."],
    ],
  },
  {
    id: "answers", start: 24, end: 41.5,
    screen: "The answers come in, one site at a time. The counter goes up to 5 of 5.",
    lines: [
      [24.2, 26.8, "Now each recipe's own website answers."],
      [27.1, 31.1, "The tart can bake cooler, for ten more minutes."],
      [31.4, 33.8, "The carrots can't wait forty minutes."],
      [34, 35.3, "They offer twenty."],
      [35.6, 39.2, "The gratin's site can't answer, so it can't move."],
      [39.6, 41.3, "Five of five."],
    ],
  },
  {
    id: "record", start: 41.5, end: 53,
    screen: "See the fridge plan is pressed. The list of what left this page, then the plan.",
    lines: [
      [41.8, 44.1, "This is what left my page."],
      [44.3, 45.8, "Four short questions."],
      [46, 47.6, "Not my dinner time."],
      [47.8, 49.1, "Not my menu."],
      [49.4, 52.8, "And here is the plan for my fridge."],
    ],
  },
  {
    id: "shelf", start: 53, end: 62,
    screen: "The shelf dial goes from 3 to 2. The carrots are left out. Use 3 shelves brings them back.",
    lines: [
      [53.2, 56.2, "If I lose one shelf, it plans again."],
      [56.5, 58.3, "One dish does not fit."],
      [58.5, 60.6, "It tells me which one."],
    ],
  },
  {
    id: "agents", start: 62, end: 78,
    screen: "The network file, open in the browser: host and timekeeper. Then the assistant on the page.",
    lines: [
      [62.2, 66.4, `With my own AI key, I also get ${AGENTS.word} agents.`],
      [66.6, 68.9, "One public file describes them."],
      [69.1, 71.7, "They run here, in my browser."],
      [71.9, 74.3, "I can ask in my own words."],
      [74.5, 77.7, "Without a key, the oven still works."],
    ],
  },
  {
    id: "publish", start: 78, end: 100,
    screen: "A recipe page is pasted and gets settings. Its small site is downloaded, served, and added to the oven.",
    lines: [
      [78.3, 80.2, "Do you write recipes?"],
      [80.4, 82, "Paste your page."],
      [82.3, 85.6, "Say how far the dish can bend."],
      [86.4, 88.3, "Ask it a question."],
      [88.6, 92, "Download a small website that answers for you."],
      [92.6, 94.2, "Put it online."],
      [95, 98, "Now the oven can ask it."],
    ],
  },
  {
    id: "end", start: 100, end: 111,
    screen: "The oven asks the new site. Six of six, and it stays calm.",
    lines: [
      [100.2, 104, "Only the cook knows what a recipe can take."],
      [104.2, 106.6, "Now their website can say it."],
      [106.9, 108.8, "I'm Harith, from Malaysia."],
      [109, 110.8, "This is One Oven."],
    ],
  },
];

/** How long the footage is, in seconds. */
export const LENGTH = SCENES.at(-1).end;

/** Scene end time by id. */
export const endOf = (id) => SCENES.find((scene) => scene.id === id).end;

const count = (text) => text.split(/\s+/).filter(Boolean).length;
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const exact = (seconds) => `${clock(seconds)}${seconds % 1 ? ".5" : ""}`;
const stamp = (seconds) => new Date(Math.round(seconds * 1000)).toISOString().slice(11, 23).replace(".", ",");

/** The captions file. */
export function captions() {
  return SCENES.flatMap((scene) => scene.lines).map(([start, end, text], i) => `${i + 1}\n${stamp(start)} --> ${stamp(end)}\n${text}\n`).join("\n");
}

/** SCRIPT.md. */
export function script() {
  const all = SCENES.flatMap((scene) => scene.lines).map((line) => line[2]);
  const words = all.reduce((sum, text) => sum + count(text), 0);
  const rows = SCENES.map((scene) => `| ${exact(scene.start)} | ${exact(scene.end)} | ${scene.screen} | ${scene.lines.map((line) => line[2]).join(" ")} |`);
  const big = SCENES.map((scene) => `## ${clock(scene.start)}\n\n${scene.lines.map((line) => `# ${line[2]}`).join("\n\n")}`);
  return `# Script

${words} words in ${LENGTH} seconds, about ${Math.round((words / LENGTH) * 60)} words a minute with the pauses. The contest wants you to explain the project yourself, so record your own voice. Do not use a text-to-speech voice.

Every sentence below is true of the product. In the assistant scene the film shows a message being typed, not an answer, because no AI key was used. If you change the words, keep them true.

## What to say, and when

| Start | End | On screen | Say this |
| --- | --- | --- | --- |
${rows.join("\n")}

## Reading version

Put this on a big screen. The time shows when each block starts.

${big.join("\n\n")}

## Recording tips

- Record in a quiet room with soft things in it, such as a bedroom. Turn the fan off.
- Hold the phone a hand's width from your mouth, a little to one side.
- Play the footage while you read, and start talking when the footage starts.
- One take is fine. If you trip on a word, stop, say the sentence again, and go on.
- Speak as if you are telling a friend. Keep the small pauses.

## If your take runs long

- The footage is ${LENGTH} seconds long. If your voice runs past it, the last picture stays for up to 4 seconds.
- Still too long? Leave out "Not my menu." and "I can ask in my own words." first.
- Did you start talking late? Move your voice earlier: \`./add-voice.sh my-voice.m4a --offset -0.5\`.
- The contest limit is 2 minutes. \`add-voice.sh\` stops if the video would reach 120 seconds.
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  writeFileSync(path.join(here, "SCRIPT.md"), script());
  writeFileSync(path.join(here, "captions.srt"), captions());
  console.log(`Wrote SCRIPT.md and captions.srt for ${LENGTH} seconds.`);
}
