// Mounts the assistant inside One Oven's page:
//   <script type="module" src="site.js"></script>
// It starts from the official templates/site.js of the agentify-website skill. The page
// needs an element with id "assistant"; the inside is built here when the page has none.
import { board } from "./js/board.js";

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
  static GREETING = "Tell me in your own words what has to be ready, and when. I can change dinner time, shelves and dishes, get the recipe sites asked, and put a question about one recipe to its own site. You see every question before it leaves.";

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
    failed: "The assistant could not load. The oven above still works.",
  };

  /**
   * The confirmation dialog's words for each irreversible action.
   */
  static DIALOGS = {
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
      // The page must keep working without the assistant.
      status.textContent = AssistantMount.STATUS.failed;
      console.error("Assistant startup failed", error);
      return null;
    }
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
    let composition = null;
    const makeCtx = engine._makeCtx.bind(engine);
    engine._makeCtx = (options) => {
      composition = options.composition;
      return makeCtx(options);
    };
    const partners = board.partners;
    const askVisitor = partners.askVisitor;
    partners.askVisitor = (list) => engine.askVisitor(() => askVisitor(list), composition);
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
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(`Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation, so ask the assistant to do that on its own.`);
        }
      }
    }
    // Another site's action can have the same name as one of this page's. It gets the
    // runtime's dialog, which names that site's origin.
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      confirmed = await new Promise(AssistantMount.openDialog.bind(null, AssistantMount.dialogContent(items[0])));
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
    try {
      details = AssistantMount.reviewDetails(item.action);
    } catch (error) {
      // The dialog then opens the exact call, and the visitor decides.
      console.error("Could not add details to the confirmation dialog", error);
    }
    return {
      ...AssistantMount.DIALOGS[item.action],
      details: details,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  /**
   * Say what starting over would clear, read from the board.
   *
   * :param action: The action name.
   * :return: Details by label, or {} when the action has none.
   */
  static reviewDetails(action) {
    if (action !== "start_over") {
      return {};
    }
    const state = board.state();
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
    } else {
      // Without readable details, open the exact call, so the visitor still sees it.
      exact.open = true;
    }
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
