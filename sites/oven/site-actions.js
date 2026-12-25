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
   * What each dish's status means, in words the agents can repeat.
   */
  static STATUS = {
    rigid: "its site has no agent, so it stays as printed",
    unasked: "not asked yet",
    asked: "asked",
    silent: "its site did not answer or was not allowed",
  };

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
   * The board as the agents read it: short keys in plain words, clock times, and each
   * dish with only the options its own site has declared.
   *
   * :return: Plain JSON data.
   */
  static readBoard() {
    const state = board.state();
    const names = new Map(state.dishes.map((dish) => [dish.id, dish.name]));
    const plan = state.plan || state.before;
    return {
      dinner: state.serve,
      shelves: state.shelves,
      units: "24-hour clock times. Temperatures in Celsius. Waits are minutes between oven and table.",
      ready_on_time: state.ready,
      dishes_tonight: state.total,
      dishes: state.dishes.map(SiteActions.readDish),
      clashes_if_all_follow_the_print: SiteActions.readClashes(state.jam, names),
      plan_uses: state.plan ? "printed recipes and what their own sites offered" : "printed recipes only; no site has been asked yet",
      plan: plan ? SiteActions.readPlan(plan, names) : null,
      left_this_page: (state.left_page || []).map(({ site, to, sent }) => ({ site, to, sent })),
    };
  }

  /**
   * Describe one dish for the agents.
   *
   * :param dish: One dish from the board's state.
   * :return: The dish, its site and link, and whether its site can be asked.
   */
  static readDish(dish) {
    return {
      id: dish.id,
      name: dish.name,
      site: dish.site,
      page: dish.page,
      tonight: dish.on,
      can_be_asked: dish.askable,
      status: SiteActions.STATUS[dish.status] || dish.status,
      printed: dish.printed,
      offered_by_its_site: dish.offers.map(({ temp_c, minutes, rest_max_min }) => ({ temp_c, minutes, rest_max_min })),
    };
  }

  /**
   * Describe the plan with names and clock times.
   *
   * :param plan: The board's plan, with clock times already on each dish.
   * :param names: Dish names by id.
   * :return: The placed dishes and the dishes left out.
   */
  static readPlan(plan, names) {
    const placed = [];
    for (const item of plan.placed) {
      placed.push({
        id: item.id,
        temp_c: item.option.temp_c,
        minutes: item.option.minutes,
        as_printed: item.option.printed === true,
        in: item.in,
        out: item.out,
        waits_min: item.rest,
        // The solver counts shelves from 0, and a cook from 1.
        shelf: item.shelf + 1,
      });
    }
    return { placed: placed, does_not_fit: plan.left_out.map((id) => names.get(id) || id) };
  }

  /**
   * Name the dishes that clash when every dish follows its printed recipe.
   *
   * :param jammed: The board's jam: each dish at its printed time, with its clashes.
   * :param names: Dish names by id.
   * :return: One entry for each dish that clashes.
   */
  static readClashes(jammed, names) {
    const clashes = [];
    for (const item of jammed || []) {
      if (item.clashes.length) {
        clashes.push({
          id: item.id,
          temp_c: item.option.temp_c,
          clashes_with: item.clashes.map((id) => names.get(id) || id),
        });
      }
    }
    return clashes;
  }

  /**
   * Wait for one of the board's operations, then give the action's result.
   *
   * :param operation: The operation's result, or a promise of it.
   * :return: A promise of the refusal unchanged, or ok with the new board.
   */
  static async settle(operation) {
    const result = await operation;
    if (!result?.ok) {
      return { ok: false, reason: result?.reason || "The page refused, and nothing changed." };
    }
    return { ok: true, ...(result.answer ? { answer: result.answer } : {}), board: SiteActions.readBoard() };
  }

  /**
   * Read the board. Changes nothing.
   */
  static getBoard() {
    return {
      name: "get_board",
      description: "Read the oven plan on this page: dinner time, shelves, each dish with its site, link, printed temperature and time, whether its site can be asked, what that site has already said, which dishes clash, and the current plan. Changes nothing. Call it before answering about the plan or a dish, and again in each turn that needs it: the visitor can also use the page.",
      effect: "read",
      inputSchema: NO_INPUT,
      execute: SiteActions.readBoard,
    };
  }

  /**
   * Change dinner time or the number of shelves.
   */
  static setDinner() {
    return {
      name: "set_dinner",
      description: "Set when dinner is and how many oven shelves can be used at once. Call it only when the visitor asks. Contacts nobody. Give both values: read the one the visitor did not change from website_get_board. Returns the new board, or ok false with a reason.",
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
      description: "Put one dish on tonight's menu or take it off. Call it only when the visitor asks. Contacts nobody. What its site already said is kept. Returns the new board, or ok false with a reason.",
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
      description: "Ask one dish's own site whether it can bake at a temperature and then wait before dinner. Call it only when the visitor wants that answer, for a dish whose can_be_asked is true. The page shows the visitor the site and the exact question first, unless they already allowed that site. Returns the site's answer (yes, counter or no, with the temperature, minutes and longest wait it offers) and puts it on the board. ok false means the visitor said no or the site did not answer.",
      // It asks another site, so it can take the visitor's time to allow it.
      effect: "write",
      timeoutMs: 180000,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["dish", "temp_c", "rest_min"],
        properties: {
          dish: DISH_FIELD,
          temp_c: { type: "integer", minimum: 100, maximum: 260, description: "Oven temperature to ask about, in Celsius." },
          rest_min: { type: "integer", minimum: 0, maximum: 180, description: "Minutes it would wait between oven and table. 0 for none." },
        },
      },
      execute: (args) => SiteActions.settle(board.askCook({ dish: args.dish, temp_c: args.temp_c, rest_min: args.rest_min })),
    };
  }

  /**
   * Run the whole round of questions and place the dishes, as the page's main button does.
   */
  static makePlan() {
    return {
      name: "make_plan",
      description: "Make the whole plan, exactly as the page's \"Ask the cooks\" button does: ask the recipe sites only the questions that matter, then place every dish that fits. Call it once, only when the visitor wants a plan or wants a clash solved. The page shows the visitor the sites and questions first. Returns the new board with the plan and what each site said.",
      effect: "write",
      timeoutMs: 300000,
      inputSchema: NO_INPUT,
      execute: () => SiteActions.settle(board.askAll()),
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
