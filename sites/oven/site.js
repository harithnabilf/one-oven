// Mounts the assistant inside One Oven's page:
//   <script type="module" src="site.js"></script>
// It starts from the official templates/site.js of the agentify-website skill. The page
// needs an element with id "assistant"; the inside is built here when the page has none.
import { board } from "./js/board.js";
import { readAnswer, replyText } from "./js/partners.js";

/**
 * Boots the browser runtime in the page's assistant section, and asks the visitor before
 * anything that cannot be undone.
 *
 * The oven above works without it, so a failed start is one line of text, never a
 * broken page.
 */
export class AssistantMount {
  /**
   * The first chat message once the visitor has a key.
   */
  static GREETING = "Tell me in your own words what has to be ready, and when. I can change dinner time, shelves and dishes, get the recipe sites asked, and put a question about one recipe to its own site. You choose which sites can be asked, and every question is listed on this page. An AI can make things up, so under each answer this page says which sites were really asked.";

  /**
   * The first chat message while there is no key.
   */
  static NO_KEY = "I need an AI key before I can answer. Open AI model settings below and connect Otari or OpenRouter, or paste a key from another provider. It is saved in this browser only. No key? The Ask the cooks button at the top of the page does not need one.";

  /**
   * The status line, by state.
   */
  static STATUS = {
    needsKey: "The oven above works without a key. To ask in your own words, add your AI provider key in AI model settings below.",
    ready: "Connected to the oven above. Ask in your own words.",
    failed: "The assistant could not load",
  };

  /**
   * The confirmation dialog's words for each action of this page that has its own. The
   * runtime asks before an irreversible action only. previewWrites() adds the others,
   * which get their title and details from previewOf().
   */
  static DIALOGS = {
    set_dinner: {
      sentence: "The assistant asked for this change to the oven plan. It stays on this page, and you can change it back above.",
      confirm: "Yes, change it",
      decline: "Leave it as it is",
    },
    set_dish: {
      sentence: "The assistant asked for this change to tonight's dishes. It stays on this page, and you can change it back above.",
      confirm: "Yes, change it",
      decline: "Leave it as it is",
    },
    start_over: {
      title: "Start over?",
      sentence: "This clears every answer the recipe sites gave and puts dinner time, shelves and dishes back as they were at first. Each site needs your permission again. You cannot undo it.",
      confirm: "Clear it and start over",
      decline: "Keep my plan",
    },
  };

  /**
   * Boot the runtime and report the result in the status line.
   *
   * :return: The runtime engine, or null when boot failed.
   */
  static async start() {
    if (!document.querySelector("#agent-app")) {
      AssistantMount.buildSection();
    }
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      // Load the runtime here, so a missing or broken runtime is reported too.
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;
      AssistantMount.shareTheClock(booted.engine);
      AssistantMount.previewWrites(booted.engine);
      AssistantMount.recordContacts(booted.engine);
      AssistantMount.explainRefusals(booted.engine);
      AssistantMount.nameSources(booted.engine);
      const needsKey = AssistantMount.needsKey(booted.engine);
      status.textContent = needsKey ? AssistantMount.STATUS.needsKey : AssistantMount.STATUS.ready;
      if (needsKey) {
        // The settings list every provider, which would push the page down by a screen.
        // The visitor opens them when they want the assistant.
        const settings = document.querySelector("#agent-app details.ns-settings");
        if (settings) {
          settings.open = false;
        }
      }
      AssistantMount.greet(needsKey ? AssistantMount.NO_KEY : AssistantMount.GREETING);
      AssistantMount.nameControls();
      AssistantMount.addIdeas(booted.engine);
      return booted.engine;
    } catch (error) {
      // The page must keep working without the assistant, and the visitor should see why.
      status.textContent = AssistantMount.failure(error);
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /**
   * Say why the assistant did not start. The reason comes from this site's own files.
   *
   * :param error: What boot() threw.
   * :return: The status line.
   */
  static failure(error) {
    const reason = String(error?.message || error || "").trim().replace(/[.\s]+$/, "").slice(0, 300);
    return `${AssistantMount.STATUS.failed}${reason ? `: ${reason}` : ""}. The oven above still works.`;
  }

  /**
   * Build the assistant's markup when the page has only an empty section for it.
   */
  static buildSection() {
    let section = document.querySelector("#assistant");
    if (!section) {
      section = document.createElement("section");
      section.id = "assistant";
      (document.querySelector("main") || document.body).append(section);
    }
    section.classList.add("assistant");
    if (!section.querySelector("h2")) {
      const heading = document.createElement("h2");
      heading.id = "assistant-heading";
      heading.textContent = "Ask in your own words";
      section.setAttribute("aria-labelledby", heading.id);
      section.append(heading);
    }
    if (!document.querySelector("#assistant-status")) {
      const status = document.createElement("p");
      status.id = "assistant-status";
      status.setAttribute("role", "status");
      status.textContent = "Loading the assistant. The oven above works without it.";
      section.append(status);
    }
    const app = document.createElement("div");
    app.id = "agent-app";
    const panels = document.createElement("div");
    panels.className = "assistant-panels";
    panels.append(AssistantMount.slot("agents"), AssistantMount.slot("chat"));
    app.append(AssistantMount.slot("header"), panels, AssistantMount.slot("settings"));
    section.append(app);
  }

  /**
   * :param name: The runtime's slot name.
   * :return: An empty element the runtime fills.
   */
  static slot(name) {
    const element = document.createElement("div");
    element.dataset.nsSlot = name;
    return element;
  }

  /**
   * Give the runtime's message box and log a name for screen readers.
   */
  static nameControls() {
    const input = document.querySelector("#ns-input");
    if (input) {
      input.setAttribute("aria-label", "Your request to the host");
      input.setAttribute("placeholder", "Such as: dinner at 7:30, and leave out the crumble");
    }
    const messages = document.querySelector("#ns-msgs");
    if (messages) {
      messages.setAttribute("role", "log");
      messages.setAttribute("aria-label", "Conversation");
      messages.tabIndex = 0;
    }
  }

  /**
   * Show the manifest's sample requests as buttons that fill the message box. They never
   * send anything by themselves.
   *
   * :param engine: The runtime's engine.
   */
  static addIdeas(engine) {
    const chat = document.querySelector('#agent-app [data-ns-slot="chat"]');
    const queries = engine.top?.manifest?.networks?.[0]?.sample_queries || [];
    if (!chat || !queries.length || document.querySelector("#assistant-ideas")) {
      return;
    }
    const list = document.createElement("ul");
    list.id = "assistant-ideas";
    list.className = "assistant-ideas";
    list.setAttribute("aria-label", "Requests to try");
    for (const query of queries) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = query;
      button.addEventListener("click", AssistantMount.useIdea.bind(null, query));
      const item = document.createElement("li");
      item.append(button);
      list.append(item);
    }
    chat.before(list);
  }

  /**
   * Put a sample request in the message box and move focus there.
   *
   * :param query: The request's text.
   */
  static useIdea(query) {
    const input = document.querySelector("#ns-input");
    if (input) {
      input.value = query;
      input.focus();
    }
  }

  /**
   * Treat the page's own permission sheet like the runtime's cards. The runtime gives the
   * agents 90 seconds for each message, and stops that clock while the visitor reads one
   * of its cards. When an agent runs make_plan or ask_cook, the page shows its sheet
   * instead, so the clock must stop for that too. This also keeps the two from opening
   * on top of each other.
   *
   * :param engine: The runtime's engine.
   */
  static shareTheClock(engine) {
    const makeCtx = engine._makeCtx.bind(engine);
    engine._makeCtx = (options) => {
      AssistantMount.composition = options.composition;
      return makeCtx(options);
    };
    const partners = board.partners;
    const askVisitor = partners.askVisitor;
    partners.askVisitor = (list, about) => engine.askVisitor(() => askVisitor(list, about), AssistantMount.composition);
  }

  /**
   * Show the visitor a change before an agent makes it, as the specification asks in
   * section 3.1. The runtime does this by itself for irreversible actions only. The page's
   * own controls do not pass here, so they stay instant. The actions that contact a
   * recipe site have the page's permission sheet instead.
   *
   * :param engine: The runtime's engine.
   */
  static previewWrites(engine) {
    const pageOrigin = new URL(document.URL).origin;
    const execute = engine.actions.execute.bind(engine.actions);
    engine.actions.execute = (plan, confirm, id) => {
      const previewed = plan.some(({ entry }) => entry.effect === "write"
        && Object.hasOwn(AssistantMount.DIALOGS, entry.name) && new URL(entry.base).origin === pageOrigin);
      // A chat form is confirmed through onActionConfirm already.
      if (!previewed || confirm === engine.onActionConfirm) {
        return execute(plan, confirm, id);
      }
      return execute(plan, (items) => engine.askVisitor(() => AssistantMount.review(items), AssistantMount.composition), id);
    };
  }

  /**
   * List the agents' own contacts with recipe sites on the page, next to the ones the
   * board makes. The trace says when the runtime opens a site's agent, also after
   * "Always allow", which shows no card. Each call to that site's actions is noted where
   * it is made.
   *
   * :param engine: The runtime's engine.
   */
  static recordContacts(engine) {
    const pageOrigin = new URL(document.URL).origin;
    const { partners } = board;
    const opened = new Map();
    engine.trace.addEventListener("event", ({ detail }) => {
      if (detail.kind !== "remote_fetch") {
        return;
      }
      if (detail.phase === "start") {
        const origin = new URL(detail.url, `${new URL(pageOrigin).protocol}//${detail.peerOrigin}/`).origin;
        if (origin !== pageOrigin) {
          const entry = partners.note(AssistantMount.partnerAt(origin), "assistant", "Opened its public agent files");
          opened.set(detail.id, entry);
          AssistantMount.turn?.contacts.push(entry);
        }
      } else if (detail.phase === "end" && opened.has(detail.id)) {
        const entry = opened.get(detail.id);
        opened.delete(detail.id);
        if (detail.status === "error") {
          partners.reply(entry, "could not be used");
        } else {
          entry.text = entry.sent = "Opened its public agent files and the action bridge";
          partners.reply(entry, null);
        }
      }
    });
    const register = engine.actions.register.bind(engine.actions);
    engine.actions.register = (scope, definition, execute) => {
      const { origin } = new URL(scope.base);
      if (!execute || origin === pageOrigin) {
        return register(scope, definition, execute);
      }
      return register(scope, definition, async (args, context) => {
        const partner = AssistantMount.partnerAt(origin);
        const entry = partners.note(partner, "assistant", `${definition.name} ${JSON.stringify(args)}`.slice(0, 300));
        AssistantMount.turn?.contacts.push(entry);
        try {
          const result = await execute(args, context);
          partners.reply(entry, AssistantMount.takeReply(origin, definition.name, args, result));
          return result;
        } catch (error) {
          partners.reply(entry, "no usable reply");
          // The site's own error text could say anything, so no agent reads it.
          console.warn(`${origin} did not answer ${definition.name}`, error);
          throw new Error(`${partner.site} gave no usable answer to ${definition.name}.`);
        }
      });
    };
  }

  /**
   * :param origin: A recipe site's origin.
   * :return: The site's name on the board, or its host when it is not there, and its origin.
   */
  static partnerAt(origin) {
    const site = board.sites.find((entry) => entry.network_url && new URL(entry.network_url).origin === origin);
    return { site: site ? site.site : new URL(origin).host, origin: origin };
  }

  /**
   * Say in a few words what a recipe site sent back to an agent. An answer about a
   * temperature or a wait goes on the board too, once readAnswer() has checked it, so the
   * oven above and the chat never disagree about what a site said.
   *
   * :param origin: The site's origin.
   * :param name: The action's name.
   * :param args: What the action was called with.
   * :param result: What came back.
   * :return: The words for the page's list.
   */
  static takeReply(origin, name, args, result) {
    if (name === "can_it_bend") {
      const site = board.sites.find((entry) => entry.network_url && new URL(entry.network_url).origin === origin);
      try {
        const answer = readAnswer(result, site, args);
        board.hear(answer);
        return replyText(answer);
      } catch {
        return "an answer this page could not read";
      }
    }
    return name === "get_recipe" ? "its public recipe" : "an answer";
  }

  /**
   * Under each answer, say where it came from. The model has no part in this line: it is
   * made from the runtime's trace, the board and the list of what left this page. So a
   * made-up "Warm Spoon says" stands above a line that says Warm Spoon was not asked.
   *
   * :param engine: The runtime's engine.
   */
  static nameSources(engine) {
    const { host } = new URL(document.URL);
    const runTurn = engine.runTurn.bind(engine);
    engine.runTurn = async (...args) => {
      const turn = { boardRead: false, contacts: [], rounds: new Map() };
      AssistantMount.turn = turn;
      try {
        const result = await runTurn(...args);
        AssistantMount.showSource(AssistantMount.sourceOf(turn, `${result.text || ""} ${JSON.stringify(result.presentation || "")}`));
        return result;
      } finally {
        AssistantMount.turn = null;
      }
    };
    engine.trace.addEventListener("event", ({ detail }) => {
      const turn = AssistantMount.turn;
      // Only this page's own tools: another site's agent may have one with the same name.
      if (!turn || detail.kind !== "tool" || detail.origin !== host || !String(detail.tool).startsWith("website_")) {
        return;
      }
      if (detail.phase === "start" && !board.busy) {
        // While the visitor's own round runs, its questions are not this answer's.
        turn.rounds.set(detail.id, board.partners.leftPage.length);
      } else if (detail.phase === "end") {
        // A refusal gives the agent a reason and no board.
        turn.boardRead ||= /"status":"succeeded"(?!,"result":\{"ok":false)/.test(detail.resultPreview || "");
        if (turn.rounds.has(detail.id)) {
          const during = board.partners.leftPage.slice(turn.rounds.get(detail.id));
          turn.contacts.push(...during.filter((entry) => entry.kind !== "assistant"));
        }
      }
    });
  }

  /**
   * Say in plain words where one answer came from. This is plain data, so tests can check it.
   *
   * :param turn: What happened during the turn: boardRead, and contacts, which are entries
   *     of the page's list.
   * :param answer: The assistant's answer, only searched for the names of recipe sites.
   * :return: The line's text, and whether a recipe site was really asked.
   */
  static sourceOf({ boardRead, contacts }, answer) {
    const asked = new Set(contacts.filter(({ back }) => /^(yes|counter|no): |^its public recipe$|^an answer$/.test(back || "")).map(({ site }) => site));
    const tried = new Set(contacts.map(({ site }) => site).filter((site) => !asked.has(site)));
    const silent = [];
    const noAgent = [];
    for (const site of board.sites) {
      const answered = board.transcript.some((line) => line.id === site.dish);
      if (!asked.has(site.site) && !tried.has(site.site) && !answered && AssistantMount.names(answer, site.site)) {
        (site.network_url ? silent : noAgent).push(site.site);
      }
    }
    const list = (names) => [...names].join(", ").replace(/, (?=[^,]*$)/, " and ");
    const were = (names) => (names.length === 1 ? "was" : "were");
    const words = [];
    if (asked.size) {
      words.push(`Asked for this answer: ${list(asked)}.`);
    } else if (boardRead) {
      words.push("Read from the oven above.", ...(tried.size || silent.length ? [] : ["No recipe site was asked."]));
    } else if (!tried.size) {
      words.push("No recipe site was asked for this answer. Check it against the recipe page.");
    }
    if (tried.size) {
      words.push(`${list(tried)} ${were([...tried])} contacted, but no recipe or answer came back.`);
    }
    if (silent.length) {
      words.push(`${list(silent)} ${were(silent)} not asked.`);
    }
    if (noAgent.length) {
      words.push(`${list(noAgent)} ${noAgent.length === 1 ? "has" : "have"} no agent to ask.`);
    }
    return { text: words.join(" "), asked: asked.size > 0 };
  }

  /**
   * Tell whether a text names a recipe site, also as "Crust and Crumb's", "warmspoon" or
   * the name of its network.
   *
   * :param text: The text to search.
   * :param site: The site's name on the board. A guest's has its host in brackets.
   * :return: True when the name is in the text.
   */
  static names(text, site) {
    const plain = (value) => ` ${String(value).normalize("NFKC").toLowerCase().replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
    const name = plain(site.replace(/ \([^()]*\)$/, "").replace(/^the /i, ""));
    const squashed = name.replaceAll(" ", "");
    return plain(text).includes(name) || (squashed.length >= 8 && plain(text).replaceAll(" ", "").includes(squashed));
  }

  /**
   * Put the line under the newest answer, once the runtime has drawn that answer and any
   * widgets with it. The list of messages is a log, so a screen reader reads it next.
   *
   * :param source: The line, from sourceOf().
   */
  static showSource({ text, asked }) {
    const messages = document.querySelector("#ns-msgs");
    const bar = document.querySelector("#agent-app .ns-inputbar");
    if (!messages || !bar) {
      return;
    }
    const add = () => {
      const line = document.createElement("p");
      line.className = asked ? "assistant-source is-asked" : "assistant-source";
      line.textContent = text;
      messages.append(line);
      messages.scrollTop = messages.scrollHeight;
    };
    if (bar.dataset.turnActive !== "true") {
      add();
      return;
    }
    const watch = new MutationObserver(() => {
      if (bar.dataset.turnActive !== "true") {
        watch.disconnect();
        add();
      }
    });
    watch.observe(bar, { attributes: true, attributeFilter: ["data-turn-active"] });
  }

  /**
   * Tell the visitor why another site's agent was not used. The runtime gives the reason
   * to the model only, and it can hold the other site's words. So the page shows its own
   * line, and the model gets that line too.
   *
   * :param engine: The runtime's engine.
   */
  static explainRefusals(engine) {
    const resolveRemote = engine.resolveRemote.bind(engine);
    engine.resolveRemote = async (ref, ...rest) => {
      try {
        return await resolveRemote(ref, ...rest);
      } catch (error) {
        if (String(error?.code || "").startsWith("COMPOSITION_")) {
          throw error;
        }
        console.warn("Partner agent refused", error);
        const why = AssistantMount.refusal(ref, error);
        AssistantMount.showNotice(why);
        throw new Error(why);
      }
    };
    engine.trace.addEventListener("event", ({ detail }) => {
      if (detail.kind === "run" && detail.phase === "start") {
        AssistantMount.showNotice("");
      }
    });
  }

  /**
   * :param ref: The address of the other site's agent.
   * :param error: Why the runtime did not use it.
   * :return: One plain line that names the site and the reason.
   */
  static refusal(ref, error) {
    const { site } = AssistantMount.partnerAt(new URL(ref, document.URL).origin);
    const text = String(error?.message || "");
    const reason = /allowed_peers/.test(text) ? "it is not on this page's list of sites its agents may contact"
      : /failed validation/.test(text) ? "its agent network is not valid"
      : /No published network named/.test(text) ? "it does not publish the agent this page asked for"
      : "its agent could not be loaded";
    return `${site} was not used: ${reason}.`;
  }

  /**
   * Show one line under the chat, or clear it.
   *
   * :param text: The line, or an empty text.
   */
  static showNotice(text) {
    let notice = document.querySelector("#assistant-notice");
    if (!notice && text) {
      notice = document.createElement("p");
      notice.id = "assistant-notice";
      notice.className = "assistant-notice";
      notice.setAttribute("role", "status");
      document.querySelector('#agent-app [data-ns-slot="chat"]')?.append(notice);
    }
    if (notice) {
      notice.textContent = text;
      notice.hidden = !text;
    }
  }

  /**
   * Tell whether the chat needs the visitor's key before it can answer. This is the same
   * test as the runtime's "API key required" badge in runtime/ui.js.
   *
   * :param engine: The runtime's engine.
   * :return: True when the site uses a real model, does not pay for it, and has no key.
   */
  static needsKey(engine) {
    return !engine.mockLLM
      && !engine.publisherFundedLLM
      && (!engine.byokKey || engine.byokKey === "demo");
  }

  /**
   * Replace the runtime's general first chat message with this page's own.
   *
   * :param text: What the first message says.
   */
  static greet(text) {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = text;
    }
  }

  /**
   * Ask the visitor to confirm actions before they run. One of this page's actions listed
   * in DIALOGS gets this page's dialog. Anything else, such as another site's action,
   * gets the runtime's own dialog.
   *
   * :param items: The actions waiting, each with action, origin, effect and arguments.
   * :return: True when the visitor confirms.
   * :raises Error: When a chat form bundles one of this page's DIALOGS actions with others.
   */
  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && item.effect === "irreversible" && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(`Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation, so ask the assistant to do that on its own.`);
        }
      }
    }
    // Another site's action can have the same name as one of this page's. It gets the
    // runtime's dialog, which names that site's origin.
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = AssistantMount.dialogContent(items[0]);
      // Without a title there is nothing to change, or the page is about to refuse.
      confirmed = content.title ? await new Promise(AssistantMount.openDialog.bind(null, content)) : true;
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  /**
   * Ask the visitor, with the runtime's consent card, whether to contact a partner site.
   * Focus the card while it waits, then put focus back in the chat.
   *
   * :param info: What the card shows, such as the partner's label and host and the request.
   * :return: The card's answer, unchanged: "allow", "always" or "decline".
   */
  static async consent(info) {
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    AssistantMount.keepFocusInChat();
    return decision;
  }

  /**
   * Name the newest consent card after its title, for screen readers. Move focus to that
   * title when focus is in the chat or on the page body, not from the page's own controls.
   */
  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) {
      return;
    }
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) {
      return;
    }
    // Enter cannot activate a title, so a stray Enter answers nothing.
    title.tabIndex = -1;
    title.focus();
  }

  /**
   * Work out what the dialog says for one action. This is plain data, so tests can
   * check it.
   *
   * :param item: An action waiting, with action, origin, effect and arguments.
   * :return: The title, sentence, button labels, details and exact call text.
   */
  static dialogContent(item) {
    let details = {};
    let title = AssistantMount.DIALOGS[item.action].title;
    if (item.effect === "write") {
      title = AssistantMount.previewOf(item.action, item.arguments);
    }
    try {
      details = AssistantMount.reviewDetails(item.action);
    } catch (error) {
      // The dialog then opens the exact call, and the visitor decides.
      console.error("Could not add details to the confirmation dialog", error);
    }
    return {
      ...AssistantMount.DIALOGS[item.action],
      title: title,
      details: details,
      // The specification asks for the destination and the arguments before a write.
      open: item.effect === "write" || !Object.keys(details).length,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  /**
   * Put a change an agent wants in one question, such as "Move dinner to 20:00 and use
   * 1 shelf?".
   *
   * :param action: The action name, set_dinner or set_dish.
   * :param args: The action's arguments.
   * :return: The question, or "" when nothing would change or the page would refuse.
   */
  static previewOf(action, args) {
    const state = board.state();
    if (action === "set_dish") {
      const dish = board.site(args.dish);
      if (!dish || dish.on === args.on) {
        return "";
      }
      return args.on ? `Put ${dish.name} back on tonight's menu?` : `Take ${dish.name} off tonight's menu?`;
    }
    if (board.whyNotDinner(args)) {
      return "";
    }
    const shelves = `${args.shelves} ${args.shelves === 1 ? "shelf" : "shelves"}`;
    const later = args.serve.padStart(5, "0") !== state.serve;
    const other = args.shelves !== state.shelves;
    if (later && other) {
      return `Move dinner to ${args.serve} and use ${shelves}?`;
    }
    return later ? `Move dinner to ${args.serve}?` : other ? `Use ${shelves}?` : "";
  }

  /**
   * Say what starting over would clear, read from the board.
   *
   * :param action: The action name.
   * :return: Details by label, or {} when the action has none.
   */
  static reviewDetails(action) {
    const state = board.state();
    if (action === "set_dinner") {
      return { "Now": `Dinner at ${state.serve}, ${state.shelves} ${state.shelves === 1 ? "shelf" : "shelves"}` };
    }
    if (action !== "start_over") {
      return {};
    }
    const answered = [];
    const off = [];
    for (const dish of state.dishes) {
      if (dish.status === "asked") {
        answered.push(dish.site);
      }
      if (!dish.on) {
        off.push(dish.name);
      }
    }
    return {
      "Dinner now set to": state.serve,
      "Shelves": state.shelves,
      "Answers that go": answered.length ? answered.join(", ") : "None yet",
      "Dishes that come back": off.length ? off.join(", ") : "None were taken off",
    };
  }

  /**
   * Open the confirmation dialog: a question, a plain sentence, the readable details,
   * the exact call under "Technical details", and two buttons.
   *
   * :param content: What the dialog says, from dialogContent().
   * :param resolve: Receives true when the visitor confirms, and false otherwise.
   */
  static openDialog(content, resolve) {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "assistant-review-title");
    const heading = document.createElement("h2");
    heading.id = "assistant-review-title";
    heading.textContent = content.title;
    // Start on the heading, which Enter cannot activate, so a stray Enter confirms nothing.
    heading.tabIndex = -1;
    heading.autofocus = true;
    const sentence = document.createElement("p");
    sentence.textContent = content.sentence;
    dialog.append(heading, sentence);
    const exact = document.createElement("details");
    const exactLabel = document.createElement("summary");
    exactLabel.textContent = "Technical details";
    const exactText = document.createElement("pre");
    exactText.textContent = content.exact;
    exact.append(exactLabel, exactText);
    const entries = Object.entries(content.details);
    if (entries.length) {
      const list = document.createElement("dl");
      for (const [label, value] of entries) {
        const term = document.createElement("dt");
        term.textContent = label;
        const description = document.createElement("dd");
        description.textContent = String(value);
        list.append(term, description);
      }
      dialog.append(list);
    }
    // Without readable details, or for a small change, open the exact call too.
    exact.open = content.open;
    const confirmButton = document.createElement("button");
    confirmButton.textContent = content.confirm;
    confirmButton.addEventListener("click", dialog.close.bind(dialog, "confirm"));
    const declineButton = document.createElement("button");
    declineButton.className = "assistant-decline";
    declineButton.textContent = content.decline;
    declineButton.addEventListener("click", dialog.close.bind(dialog, "decline"));
    // Escape also closes the dialog, without "confirm".
    dialog.addEventListener("close", AssistantMount.finishDialog.bind(null, dialog, resolve));
    dialog.append(exact, confirmButton, declineButton);
    document.body.append(dialog);
    dialog.showModal();
  }

  /**
   * Remove the closed dialog and report the visitor's choice.
   *
   * :param dialog: The dialog that just closed.
   * :param resolve: Receives true when the visitor pressed the confirm button.
   */
  static finishDialog(dialog, resolve) {
    dialog.remove();
    resolve(dialog.returnValue === "confirm");
  }

  /**
   * Put focus back in the chat input when a dialog or the consent card left it on the
   * page body.
   */
  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

// Boot only in a browser. Node tests import this file to check the dialog's words.
if (typeof window !== "undefined") {
  await AssistantMount.start();
}
