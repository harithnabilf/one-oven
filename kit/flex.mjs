/**
 * Recipe Flex: a small proposed format in which a recipe says how far its dish can bend.
 * Browser safe, no dependencies. Nothing here works out a new temperature or time: every
 * answer is one of the options the record declares.
 *
 * @typedef {{temp_c:number, minutes:number, rest_max_min:number, note?:string}} Bend
 *   `rest_max_min` is the longest wait between oven and table.
 * @typedef {{flex_version:1, dish:string, name:string, site:string, url:string, printed:Bend,
 *   bends:Bend[], limit?:{min_temp_c:number, max_temp_c:number, text:string}}} Flex
 * @typedef {{dish:string, asked:{temp_c:number, rest_min:number}, answer:'yes'|'counter'|'no',
 *   offer:{temp_c:number, minutes:number, rest_max_min:number}, says:string, note?:string, url:string}} Answer
 *   `says` is the whole line. `note` is the author's own note on the offered option, alone, or
 *   an empty string when there is none.
 */

export const FLEX_VERSION = 1;
/** What a question may ask, and what a record may declare. */
export const RANGE = Object.freeze({ temp_c: [100, 260], minutes: [5, 600], rest_min: [0, 180] });
/** The longest texts a record may hold, in characters. `note` also covers `limit.text`. */
export const LIMITS = Object.freeze({ dish: 100, name: 100, site: 60, note: 160 });

/**
 * True for a setting any side of the exchange may use: 100 to 260 C, 5 to 600 minutes in
 * steps of 5, and a longest wait of 0 to 180 minutes. A page that asks other sites should
 * check every offer and printed setting with this before it uses one.
 * @param {unknown} option
 */
export function isOption(option) {
  return isObject(option) && within(option.temp_c, RANGE.temp_c)
    && within(option.minutes, RANGE.minutes) && option.minutes % 5 === 0
    && within(option.rest_max_min, RANGE.rest_min);
}

/**
 * Check a Recipe Flex record. Errors are written for the recipe's author.
 * @param {unknown} flex
 * @returns {{ok:boolean, errors:string[]}}
 */
export function validateFlex(flex) {
  const errors = [];
  if (!isObject(flex)) return { ok: false, errors: ['The record must be a JSON object.'] };
  if (flex.flex_version !== FLEX_VERSION) errors.push(`flex_version must be ${FLEX_VERSION}.`);
  if (typeof flex.dish !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(flex.dish)) {
    errors.push('dish must be a short id such as onion-tart (small letters, digits and hyphens).');
  } else if (flex.dish.length > LIMITS.dish) errors.push(tooLong('dish', flex.dish));
  for (const key of ['name', 'site']) {
    if (typeof flex[key] !== 'string' || !flex[key].trim()) errors.push(`${key} is missing.`);
    else if (flex[key].length > LIMITS[key]) errors.push(tooLong(key, flex[key]));
  }
  if (typeof flex.url !== 'string' || !/^https?:\/\/[^\s/]+/.test(flex.url)) errors.push('url must be a full web address.');

  const printedOk = checkOption(flex.printed, 'printed', errors);
  if (!Array.isArray(flex.bends)) errors.push('bends must be a list. Use an empty list if the dish cannot bend.');
  else if (flex.bends.length > 12) errors.push('bends can hold at most 12 options.');
  const bends = Array.isArray(flex.bends) ? flex.bends : [];
  const seen = new Map();
  if (printedOk) seen.set(optionKey(flex.printed), 'printed');
  bends.forEach((bend, i) => {
    const label = `bends[${i}]`;
    if (!checkOption(bend, label, errors)) return;
    const twin = seen.get(optionKey(bend));
    if (twin) errors.push(`${label} is the same as ${twin}.`);
    else seen.set(optionKey(bend), label);
  });

  if (flex.limit !== undefined) {
    const { limit } = flex;
    if (!isObject(limit) || !Number.isInteger(limit.min_temp_c) || !Number.isInteger(limit.max_temp_c)
      || typeof limit.text !== 'string' || !limit.text.trim()) {
      errors.push('limit needs min_temp_c, max_temp_c and a line of text that says why.');
    } else if (limit.min_temp_c > limit.max_temp_c) {
      errors.push('limit has min_temp_c above max_temp_c.');
    } else {
      if (limit.text.length > LIMITS.note) errors.push(tooLong('limit.text', limit.text, LIMITS.note));
      [['printed', flex.printed], ...bends.map((bend, i) => [`bends[${i}]`, bend])].forEach(([label, option]) => {
        if (!Number.isInteger(option?.temp_c)) return;
        if (option.temp_c < limit.min_temp_c || option.temp_c > limit.max_temp_c) {
          errors.push(`${label} is ${option.temp_c}C, outside the limit of ${limit.min_temp_c}C to ${limit.max_temp_c}C.`);
        }
      });
    }
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Answer "can this dish go in at temp_c and then wait rest_min?" from the record alone.
 *
 * yes: a declared option at exactly that temperature waits long enough.
 * counter: it does not, but the recipe has other options that are not the printed one. The
 *   offer is the nearest temperature that waits long enough. If none waits that long, it is
 *   the nearest temperature, at its longest wait.
 * no: the recipe declares nothing but its printed option.
 *
 * @param {Flex} flex
 * @param {{temp_c:number, rest_min?:number}} question
 * @returns {Answer}
 */
export function canItBend(flex, { temp_c, rest_min = 0 } = {}) {
  if (!within(temp_c, RANGE.temp_c)) throw new RangeError('temp_c must be a whole number from 100 to 260');
  if (!within(rest_min, RANGE.rest_min)) throw new RangeError('rest_min must be a whole number from 0 to 180');
  const reply = (answer, option, says) => ({
    dish: flex.dish,
    asked: { temp_c, rest_min },
    answer,
    offer: bare(option),
    says,
    note: option.note ?? '',
    url: flex.url,
  });
  const { printed, bends } = flex;
  const waits = (option) => option.rest_max_min >= rest_min;

  if (printed.temp_c === temp_c && waits(printed)) {
    return reply('yes', printed, `Yes. That is my printed recipe: ${printed.minutes} minutes at ${temp_c}, and ${canWait(printed)}.`);
  }
  const yes = bends.filter((bend) => bend.temp_c === temp_c && waits(bend)).sort(gentlest)[0];
  if (yes) return reply('yes', yes, withNote(`Yes. ${yes.minutes} minutes at ${temp_c}, and ${canWait(yes)}.`, yes));
  if (bends.length === 0) {
    return reply('no', printed, `No. ${flex.limit?.text ?? 'My printed recipe is the only way I go.'}`);
  }

  const near = (a, b) => Math.abs(a.temp_c - temp_c) - Math.abs(b.temp_c - temp_c) || b.rest_max_min - a.rest_max_min || gentlest(a, b);
  const patient = bends.filter(waits).sort(near)[0];
  const offer = patient ?? [...bends].sort(near)[0];
  const known = [printed, ...bends].some((option) => option.temp_c === temp_c);
  const refusal = known ? `I cannot wait ${rest_min} minute${rest_min === 1 ? '' : 's'}.` : `Not ${temp_c}.`;
  return reply('counter', offer, withNote(`${refusal} I can do ${offer.temp_c} for ${offer.minutes} minutes, and ${canWait(offer)}.`, offer));
}

/**
 * The part of a record that anyone can read on the recipe page.
 * @param {Flex} flex
 */
export function printedOf(flex) {
  return { dish: flex.dish, name: flex.name, site: flex.site, url: flex.url, printed: bare(flex.printed) };
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function within(value, [low, high]) {
  return Number.isInteger(value) && value >= low && value <= high;
}

function bare({ temp_c, minutes, rest_max_min }) {
  return { temp_c, minutes, rest_max_min };
}

function tooLong(key, text, most = LIMITS[key]) {
  return `${key} has ${text.length} characters. Use ${most} or fewer.`;
}

function optionKey({ temp_c, minutes, rest_max_min }) {
  return `${temp_c}/${minutes}/${rest_max_min}`;
}

/** Shortest bake first, then the longest wait. */
function gentlest(a, b) {
  return a.minutes - b.minutes || b.rest_max_min - a.rest_max_min;
}

function canWait({ rest_max_min }) {
  return rest_max_min === 0 ? 'I go straight to the table' : `I can wait ${rest_max_min}`;
}

function withNote(line, { note }) {
  return note ? `${line} ${note}` : line;
}

function checkOption(option, label, errors) {
  if (!isObject(option)) {
    errors.push(`${label} is missing.`);
    return false;
  }
  const before = errors.length;
  if (!within(option.temp_c, RANGE.temp_c)) errors.push(`${label}.temp_c must be a whole number from 100 to 260 (Celsius).`);
  if (!within(option.minutes, RANGE.minutes) || option.minutes % 5) errors.push(`${label}.minutes must be a multiple of 5, from 5 to 600.`);
  if (!within(option.rest_max_min, RANGE.rest_min) || option.rest_max_min % 5) errors.push(`${label}.rest_max_min must be a multiple of 5, from 0 to 180.`);
  if (option.note !== undefined && typeof option.note !== 'string') errors.push(`${label}.note must be text.`);
  else if (option.note?.length > LIMITS.note) errors.push(tooLong(`${label}.note`, option.note, LIMITS.note));
  return errors.length === before;
}
