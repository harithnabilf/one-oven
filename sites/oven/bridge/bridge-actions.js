// The one action One Oven shares with every other agent site: its oven planner.
// The build names this file in bridge/agent-manifest.json. When another site's assistant
// calls this network, the bridge loads this file in a hidden frame on this origin. The
// frame has no page, so nothing here can see a visitor's board, dishes or answers.
import { solve } from "../kit/solve.mjs";

/**
 * Shares the exact oven planner as a read that any site may call.
 */
class BridgeActions {
  /**
   * Every site on the web may plan with this: it returns only what the caller sent,
   * arranged in time.
   */
  static EVERY_SITE = ["*"];

  /**
   * Search steps before the planner gives the best plan it has so far (exact: false).
   */
  static NODE_LIMIT = 200000;

  /**
   * Register the shared read.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(BridgeActions.planOven());
  }

  /**
   * Describe the planner.
   *
   * :return: The action definition.
   */
  static planOven() {
    return {
      name: "plan_oven",
      description: "Place dishes in one oven so all are ready for one dinner time. Give each dish the temperature and time options its own recipe declares; the planner only picks from them and never makes up a new one. One temperature at a time, 10 minutes to change it, one shelf per dish. Returns each dish's option, clock times and shelf, and any dish that does not fit. Changes nothing and keeps nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      timeoutMs: 20000,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["serve", "shelves", "dishes"],
        properties: {
          serve: { type: "string", minLength: 4, maxLength: 5, description: "Dinner time as HH:MM on a 24-hour clock." },
          shelves: { type: "integer", minimum: 1, maximum: 4, description: "Shelves that can be used at once." },
          dishes: {
            type: "array",
            minItems: 1,
            maxItems: 8,
            description: "The dishes to fit in.",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "options"],
              properties: {
                id: { type: "string", minLength: 1, maxLength: 80, description: "Any name for the dish, each used once." },
                options: {
                  type: "array",
                  minItems: 1,
                  maxItems: 6,
                  description: "The ways its recipe says it can bake. Put the printed way first.",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["temp_c", "minutes", "rest_max_min"],
                    properties: {
                      temp_c: { type: "integer", minimum: 100, maximum: 260, description: "Celsius." },
                      minutes: { type: "integer", minimum: 5, maximum: 300, description: "Minutes in the oven, a multiple of 5." },
                      rest_max_min: { type: "integer", minimum: 0, maximum: 180, description: "Longest wait between oven and table." },
                      printed: { type: "boolean", description: "True for the way the recipe prints. The first option if left out." },
                    },
                  },
                },
              },
            },
          },
        },
      },
      execute: BridgeActions.plan,
    };
  }

  /**
   * Check the request, then run the same solver the page uses.
   *
   * :param args: The validated arguments with serve, shelves and dishes.
   * :return: The solver's output with clock times added, or {ok: false, reason}.
   */
  static plan(args) {
    const serve = BridgeActions.minutes(args.serve);
    if (serve === null) {
      return { ok: false, reason: "Give the dinner time as HH:MM on a 24-hour clock, such as 19:00.", field: "serve" };
    }
    const seen = new Set();
    const items = [];
    for (const dish of args.dishes) {
      if (seen.has(dish.id)) {
        return { ok: false, reason: `The dish "${dish.id}" is listed twice.`, field: "dishes" };
      }
      seen.add(dish.id);
      const marked = dish.options.some((option) => option.printed === true);
      const options = [];
      for (const [index, option] of dish.options.entries()) {
        if (option.minutes % 5 !== 0) {
          return { ok: false, reason: `"${dish.id}" has a time of ${option.minutes} minutes. Use multiples of 5.`, field: "dishes" };
        }
        options.push({
          temp_c: option.temp_c,
          minutes: option.minutes,
          rest_max_min: option.rest_max_min,
          printed: marked ? option.printed === true : index === 0,
        });
      }
      items.push({ id: dish.id, options: options });
    }
    const plan = solve({
      serve: serve,
      shelves: args.shelves,
      // Look back at most eight hours, and never past midnight.
      earliest: Math.max(0, serve - 480),
      items: items,
      node_limit: BridgeActions.NODE_LIMIT,
    });
    const placed = [];
    for (const item of plan.placed) {
      placed.push({ ...item, in: BridgeActions.clock(item.start), out: BridgeActions.clock(item.end) });
    }
    return { ok: true, ...plan, placed: placed };
  }

  /**
   * Read a 24-hour clock time.
   *
   * :param text: A time such as "19:00".
   * :return: Minutes from midnight, or null when the text is not a time.
   */
  static minutes(text) {
    const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text);
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  }

  /**
   * Write minutes from midnight as a clock time.
   *
   * :param minutes: Minutes from midnight.
   * :return: The time, such as "17:35".
   */
  static clock(minutes) {
    return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  }
}

// The bridge calls the module's registerActions export.
export const registerActions = BridgeActions.registerActions;
