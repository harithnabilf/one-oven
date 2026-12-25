// What One Oven's agents can do on this page. agent-manifest.json loads this module
// through "actions.module", and each name in "actions.agentTools" becomes a model tool
// called website_<name>.
//
// Every action wraps the same board object the page's own buttons use, so the assistant
// and the buttons share one set of rules and one state. No rule is copied here.
// The import has no ?v= query: a different URL would make a second, separate board.
import { board } from "./js/board.js";

const NO_INPUT = { type: "object", properties: {}, additionalProperties: false };

const DISH_FIELD = {
  type: "string",
  minLength: 1,
  maxLength: 80,
  description: "Dish id from website_get_board, such as \"onion-tart\".",
};

/**
 * Describes the board's operations as actions the agents can call.
 */
class SiteActions {
  /**
   * What each dish's status means, in words the agents can repeat. An answered dish shows
   * what its site offered instead.
   */
  static STATUS = {
    rigid: "no agent, so nobody to ask and it cooks as printed",
    unasked: "not asked yet",
    asked: "answered: nothing but the printed setting",
    declined: "the visitor did not allow asking it",
    silent: "asked, but gave no usable answer",
  };

  /**
   * What the board tells the agents to do while a round of questions could still help. Both
   * agents read the board, so the line names each one's own tool.
   */
  static NEXT = "more dishes could fit. If the visitor asked to get dinner ready or make dishes fit, do not answer yet: the host calls timekeeper now, and timekeeper calls website_make_plan now";

  /**
   * Register every action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(SiteActions.getBoard());
    actions.register(SiteActions.setDinner());
    actions.register(SiteActions.setDish());
    actions.register(SiteActions.askCook());
    actions.register(SiteActions.makePlan());
    actions.register(SiteActions.startOver());
  }

  /**
   * Put a setting in words, with its units.
   *
   * :param option: A printed recipe or an offer from its site.
   * :return: Text such as "180 °C 45 min, can wait 40".
   */
  static setting({ temp_c, minutes, rest_max_min }) {
    return `${temp_c} °C ${minutes} min, can wait ${rest_max_min}`;
  }

  /**
   * The board as the agents read it: few keys, clock times, one entry for each dish, and
   * only settings its own site has declared. A small model on the visitor's computer may
   * read this in every turn, so nothing is said twice and empty facts are left out.
   *
   * :param planned: True right after the whole plan was made, when there is nothing to
   *     do next.
   * :return: Plain JSON data.
   */
  static readBoard({ planned = false } = {}) {
    const state = board.state();
    const plan = state.plan || state.before;
    const dishes = {};
    for (const dish of state.dishes) {
      dishes[dish.id] = SiteActions.readDish(dish, plan);
    }
    return {
      dinner: state.serve,
      shelves: state.shelves,
      units: "waits are minutes from oven to table",
      ready: `${state.ready} of ${state.total} dishes on time`,
      ...(plan.placed.length ? { fit: plan.placed.map((entry) => entry.id).join(", ") } : {}),
      ...(plan.left_out.length ? { do_not_fit: plan.left_out.join(", ") } : {}),
      plan_from: state.plan ? "printed recipes and site offers" : "printed recipes only, no site asked yet",
      ...(plan.left_out.length ? { clash: SiteActions.readClash(state.jam) } : {}),
      ...(state.fix ? { fix: `${state.fix.shelves} shelves would fit ${state.fix.placed} of ${state.total}` } : {}),
      ...(state.exhausted ? { more_questions: "none would help" } : {}),
      dishes: dishes,
      left_this_page: SiteActions.readContacts(state.left_page),
      // Last, because a small model follows what it read last.
      ...(!planned && SiteActions.canAskMore(state, plan) ? { next: SiteActions.NEXT } : {}),
    };
  }

  /**
   * Tell whether a round of questions could still fit another dish in.
   *
   * :param state: The board's state.
   * :param plan: The plan now.
   * :return: True when a dish is left out and a site that can be asked was not asked yet.
   */
  static canAskMore(state, plan) {
    return plan.left_out.length > 0 && !state.exhausted
      && state.dishes.some((dish) => dish.on && dish.askable && dish.status === "unasked");
  }

  /**
   * Describe one dish for the agents.
   *
   * :param dish: One dish from the board's state.
   * :param plan: The plan now, with clock times on each dish.
   * :return: The dish, its site and link, what its site said, and where it is in the plan.
   */
  static readDish(dish, plan) {
    const item = plan.placed.find((entry) => entry.id === dish.id);
    const offers = dish.offers.map((offer) => `${SiteActions.setting(offer)}${offer.note ? ` ("${offer.note}")` : ""}`);
    const place = item
      // The solver counts shelves from 0, and a cook from 1.
      ? `in the oven ${item.in} to ${item.out} at ${item.option.temp_c} °C, shelf ${item.shelf + 1}${item.rest ? `, waits ${item.rest}` : ""}`
      : "does not fit";
    return {
      name: dish.name,
      site: dish.site,
      link: dish.page,
      printed: SiteActions.setting(dish.printed),
      its_site: offers.length ? `offers ${offers.join(" or ")}` : `${SiteActions.STATUS[dish.status]}${dish.status === "unasked" && dish.allowed ? ", but allowed" : ""}`,
      plan: dish.on ? place : "off tonight",
    };
  }

  /**
   * Say which dishes want which heat when every dish follows its printed recipe. Dishes
   * that want different heats are in each other's way.
   *
   * :param jammed: The board's jam: each dish at its printed time, with its clashes.
   * :return: One line, coolest first.
   */
  static readClash(jammed) {
    const byHeat = new Map();
    for (const { id, option } of jammed) {
      byHeat.set(option.temp_c, [...(byHeat.get(option.temp_c) || []), id]);
    }
    const heats = [...byHeat].sort(([a], [b]) => a - b).map(([temp, ids]) => `${temp} °C: ${ids.join(", ")}`);
    return heats.length > 1 ? `one oven heat at a time. The printed recipes want ${heats.join("; ")}. Dishes at the same heat can bake together. Dishes at different heats clash` : `not enough shelves at ${heats[0]}`;
  }

  /**
   * Count what this page and its agents asked each recipe site. The page lists every line.
   *
   * :param contacts: The board's list of contacts.
   * :return: One line.
   */
  static readContacts(contacts) {
    const asked = new Map();
    for (const { site, kind, text } of contacts) {
      asked.set(site, (asked.get(site) || 0) + (kind !== "opened" && text.includes("{") ? 1 : 0));
    }
    const sites = [...asked].map(([site, count]) => `${count} to ${site}`);
    return sites.length ? `questions: ${sites.join(", ")}. The page lists each one.` : "nothing";
  }

  /**
   * Describe one answer from a recipe site.
   *
   * :param answer: The answer from the board, already checked and cleaned.
   * :return: The answer, and the site's own words apart from its note.
   */
  static readAnswer({ answer, offer, says, note, url }) {
    return {
      answer: answer,
      offer: SiteActions.setting(offer),
      says: note && says.endsWith(note) ? says.slice(0, -note.length).trim() : says,
      ...(note ? { note: note } : {}),
      link: url,
    };
  }

  /**
   * Wait for one of the board's operations, then give the action's result.
   *
   * :param operation: The operation's result, or a promise of it.
   * :param reading: Options for readBoard().
   * :return: A promise of the refusal unchanged, or ok with the new board.
   */
  static async settle(operation, reading = {}) {
    const result = await operation;
    if (!result?.ok) {
      return { ok: false, reason: result?.reason || "The page refused, and nothing changed." };
    }
    return { ok: true, ...(result.answer ? { answer: SiteActions.readAnswer(result.answer) } : {}), board: SiteActions.readBoard(reading) };
  }

  /**
   * Read the board. Changes nothing.
   */
  static getBoard() {
    return {
      name: "get_board",
      description: "Read the oven on this page: dinner time, shelves, which dishes clash, and each dish with its site, link, printed setting, what its site said, and its place in the plan. Changes nothing, asks nobody and does not get dinner ready. Call it before you answer a question about the plan or a dish: the visitor can also use the page.",
      effect: "read",
      inputSchema: NO_INPUT,
      execute: () => SiteActions.readBoard(),
    };
  }

  /**
   * Change dinner time or the number of shelves.
   */
  static setDinner() {
    return {
      name: "set_dinner",
      description: "Move dinner to another time, or change how many oven shelves can be used at once. Call it only when the visitor asks. The page shows them the change first. Give both values: read the one they did not change from website_get_board. Returns the new board, or ok false with a reason.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["serve", "shelves"],
        properties: {
          serve: {
            type: "string",
            minLength: 4,
            maxLength: 5,
            description: "Dinner time as HH:MM on a 24-hour clock, such as \"19:30\". In five-minute steps, from 06:00.",
          },
          shelves: {
            type: "integer",
            minimum: 1,
            maximum: 4,
            description: "Shelves that can be used at once.",
          },
        },
      },
      execute: (args) => SiteActions.settle(board.setDinner({ serve: args.serve, shelves: args.shelves })),
    };
  }

  /**
   * Take a dish off tonight's menu, or put it back.
   */
  static setDish() {
    return {
      name: "set_dish",
      description: "Take one dish off tonight's menu, or put back one that was taken off. It cannot change dinner time or shelves: use website_set_dinner for those. Call it only when the visitor asks. The page shows them the change first. Returns the new board, or ok false with a reason.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["dish", "on"],
        properties: {
          dish: DISH_FIELD,
          on: { type: "boolean", description: "True to cook it tonight, false to leave it out." },
        },
      },
      execute: (args) => SiteActions.settle(board.setDish({ dish: args.dish, on: args.on })),
    };
  }

  /**
   * Ask one recipe site one question.
   */
  static askCook() {
    return {
      name: "ask_cook",
      description: "Ask one dish's own site whether it can bake at a temperature and then wait before dinner. Call it only when the visitor wants that answer. Not for a dish whose site has no agent. The page asks the visitor first if they have not allowed that site. Returns the site's answer (yes, counter or no, with the setting it offers) and puts it on the board. ok false means the visitor said no or the site gave no usable answer.",
      // It asks another site, so it can take the visitor's time to allow it.
      effect: "write",
      timeoutMs: 180000,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["dish", "temp_c", "rest_min"],
        properties: {
          dish: DISH_FIELD,
          temp_c: { type: "integer", minimum: 100, maximum: 260, description: "Oven temperature to ask about, in °C." },
          rest_min: { type: "integer", minimum: 0, maximum: 180, description: "Minutes it would wait between oven and table. 0 for none." },
        },
      },
      // The signal tells the board when the runtime has given up on this call.
      execute: (args, { signal } = {}) => SiteActions.settle(board.askCook({ dish: args.dish, temp_c: args.temp_c, rest_min: args.rest_min }, { signal })),
    };
  }

  /**
   * Run the whole round of questions and place the dishes, as the page's main button does.
   */
  static makePlan() {
    return {
      name: "make_plan",
      description: "Make the whole plan, exactly as the page's \"Ask the cooks\" button does: ask the recipe sites only the questions that matter, then place every dish that fits. Call it once, only when the visitor wants a plan or wants a clash solved. The page asks the visitor before it contacts a site they have not allowed. Returns the new board with the plan and what each site said.",
      effect: "write",
      timeoutMs: 300000,
      inputSchema: NO_INPUT,
      execute: (args, { signal } = {}) => SiteActions.settle(board.askAll({ signal }), { planned: true }),
    };
  }

  /**
   * Clear every answer and setting. It cannot be undone, so the visitor confirms first.
   */
  static startOver() {
    return {
      name: "start_over",
      description: "Clear every answer the recipe sites gave and put dinner time, shelves, dishes and permissions back as they were at first. Cannot be undone. Call it only when the visitor asks to start over. The browser asks the visitor to confirm. Returns the fresh board.",
      effect: "irreversible",
      inputSchema: NO_INPUT,
      execute: () => SiteActions.settle(board.startOver()),
    };
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
