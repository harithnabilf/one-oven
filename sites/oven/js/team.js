// The small map of agents beside the assistant. It is drawn from one_oven.network.json,
// the same file the assistant runs, so it cannot show an agent that is not there.
import { theirs } from "./oven-view.js";

const FILE = "one_oven.network.json";

/** Read a built network file: which agents it has, and which other sites they may call. */
export function readTeam(network) {
  const agents = network.tools.filter(tool => tool.instructions);
  const names = new Set(agents.map(agent => agent.name));
  const label = ref => network.link_labels?.[ref] || new URL(ref).host;
  return agents.map(agent => ({
    name: agent.name,
    does: (agent.function?.description || "").trim(),
    calls: (agent.tools || []).filter(tool => names.has(tool)),
    sites: (agent.tools || []).filter(tool => /^https?:\/\//.test(tool)).map(ref => ({ ref, label: label(ref) })),
  }));
}

const title = name => { const words = name.replaceAll("_", " "); return words[0].toUpperCase() + words.slice(1); };
const el = (tag, className, ...children) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
};
const agentNode = (name, does) => el("li", "team-agent", el("span", "team-knob"), el("div", "", el("h4", "", name), el("p", "", does)));

export async function drawTeam(root) {
  const response = await fetch(FILE);
  if (!response.ok) return;
  const team = readTeam(await response.json());
  const sites = new Map(team.flatMap(agent => agent.sites).map(site => [site.ref, site.label]));
  root.replaceChildren(
    el("h3", "", "Who answers you here"),
    el("div", "team-map",
      el("ul", "team-here", ...team.map(agent => agentNode(title(agent.name), agent.does))),
      el("div", "team-there",
        el("p", "team-when", "Join only when asked, and only if you allow it"),
        el("ul", "", ...[...sites.values()].map(label => el("li", "", el("span", "team-knob"), el("span", "", theirs(label), " ", el("small", "", "recipe author"))))),
        el("p", "", "Each recipe site’s own agent. It answers about its own recipe."))),
    el("p", "team-key", "All of them run in this page, with your own AI key. The Ask the cooks button uses none of them."),
  );
  root.hidden = false;
}
