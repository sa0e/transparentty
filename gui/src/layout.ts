/**
 * Which panels exist, where each opens, and where the arrangement is kept:
 * one for each side of the bar's switch, chats and coding sessions (ADR-0054).
 *
 * The arrangement (which panels are open, where, how large) belongs to the
 * reader's browser and is not an event: it changes how the log is looked at,
 * not what the agent did. A browser keeps stored data per address, port
 * included, so it survives a restart of the agent only when the port is fixed
 * (`TRANSPARENTTY_SERVER_PORT`).
 */

export type PanelId =
  | "conversation"
  | "inspector"
  | "events"
  | "calls"
  | "usage"
  | "context"
  | "monitor"
  | "contents"
  | "history"
  | "conversations";

/**
 * The panels that left the docking area for the rail, being the same for
 * every session of a folder (ADR-0035). A saved arrangement may still name
 * them.
 */
export const SHARED_PANELS: ReadonlySet<string> = new Set(["tools", "rules", "prompts", "agents"]);

/**
 * Panels that are gone, which a saved arrangement may still name: the first
 * new Context panel, which became Monitor (ADR-0048).
 */
export const RETIRED_PANELS: ReadonlySet<string> = new Set(["fill"]);

/** Where a panel is put when it is opened: next to another one, if that one is open. */
export type Placement = {
  readonly beside: PanelId;
  /** `within` makes it a tab behind the other panel. */
  readonly direction: "left" | "right" | "below" | "within";
};

export type PanelDescription = {
  readonly id: PanelId;
  readonly title: string;
  readonly opensAt?: Placement;
  /** How wide it starts, in pixels, when it opens beside another. The library chooses otherwise. */
  readonly width?: number;
};

/** In the order they are opened for the default arrangement. */
export const PANELS: readonly PanelDescription[] = [
  { id: "conversation", title: "Agent" },
  { id: "inspector", title: "Inspector", opensAt: { beside: "conversation", direction: "right" } },
  { id: "events", title: "Events", opensAt: { beside: "inspector", direction: "within" } },
  // Every tool call of every agent in the session, beside the log it is read from.
  { id: "calls", title: "Calls", opensAt: { beside: "events", direction: "within" } },
  // What each agent and the session were counted for, and how full each context is (ADR-0036).
  { id: "usage", title: "Usage", opensAt: { beside: "calls", direction: "within" } },
  // The desk item by item, kept while its parts move to the new Context panel.
  { id: "context", title: "Context-old", opensAt: { beside: "inspector", direction: "within" } },
  // Every agent at once: its context, its turn's numbers as they move, its newest calls (ADR-0048).
  { id: "monitor", title: "Monitor", opensAt: { beside: "context", direction: "within" } },
  // An agent's context part by part, each part's text whole; the Monitor's bar opens it (ADR-0053).
  { id: "contents", title: "Context", opensAt: { beside: "monitor", direction: "within" } },
  // Behind the conversation, so that it can stand beside the context: what was said, and what was sent.
  { id: "history", title: "History", opensAt: { beside: "conversation", direction: "within" } },
  // A narrow column at the left: the list that chooses what the others show.
  {
    id: "conversations",
    title: "Session",
    opensAt: { beside: "conversation", direction: "left" },
    width: 220,
  },
];

/**
 * What a chat opens with when it has no arrangement saved (ADR-0054): the
 * Agent wide in the middle, History behind it; a column on the right with
 * Monitor in front of Inspector, Usage and Events; the Chat panel on the left.
 * Calls, a chat making none, and Context-old start closed.
 */
const CHAT_PANELS: readonly PanelDescription[] = [
  { id: "conversation", title: "Agent" },
  // As wide as it needs, so the Agent has the most room.
  {
    id: "monitor",
    title: "Monitor",
    opensAt: { beside: "conversation", direction: "right" },
    width: 340,
  },
  { id: "inspector", title: "Inspector", opensAt: { beside: "monitor", direction: "within" } },
  { id: "usage", title: "Usage", opensAt: { beside: "inspector", direction: "within" } },
  { id: "events", title: "Events", opensAt: { beside: "usage", direction: "within" } },
  { id: "history", title: "History", opensAt: { beside: "conversation", direction: "within" } },
  {
    id: "conversations",
    title: "Chat",
    opensAt: { beside: "conversation", direction: "left" },
    width: 220,
  },
];

/** Every panel as one side of the switch names it: the Session panel is the Chat panel in a chat. */
export function panelsOn(chat: boolean): readonly PanelDescription[] {
  return chat
    ? PANELS.map((panel) => (panel.id === "conversations" ? { ...panel, title: "Chat" } : panel))
    : PANELS;
}

/** The panels one side opens with, in order, when it has no arrangement saved. */
export function defaultPanelsOf(chat: boolean): readonly PanelDescription[] {
  return chat ? CHAT_PANELS : PANELS;
}

/** The part of the browser's `localStorage` this needs, so tests can pass a stand-in. */
export type Preferences = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

/**
 * Where each side's arrangement is kept: the coding sessions' under the key
 * there always was, so it is kept, and the chats' under one of its own. The
 * number changes when a saved arrangement can no longer be read by a newer page.
 */
const keyOf = (chat: boolean): string =>
  chat ? "transparentty.layout.chat.1" : "transparentty.layout.1";

/**
 * The arrangement saved earlier, or `undefined` when there is none or it
 * cannot be read. What it holds is the docking library's business; whoever
 * restores it must be ready for it not to fit.
 */
export function savedLayout(preferences: Preferences, chat = false): unknown {
  try {
    const saved = preferences.getItem(keyOf(chat));
    return saved === null ? undefined : (JSON.parse(saved) as unknown);
  } catch {
    return undefined; // storage is switched off, or what it holds is damaged
  }
}

/**
 * A saved arrangement with these panels taken out: each from the group that
 * held it, a group left empty with it, and a branch left empty with that. The
 * rest stays as the reader left it (the owner's choice). What is not an
 * arrangement is given back as it is, for the docking library to refuse.
 */
export function withoutPanels(saved: unknown, gone: ReadonlySet<string>): unknown {
  if (!isRecord(saved)) return saved;
  const { grid, panels: all, activeGroup, ...rest } = saved;
  if (!isRecord(grid) || !isRecord(all)) return saved;
  const { root: whole } = grid;
  const root = pruned(whole, gone);
  if (root === undefined) return undefined;
  const panels = Object.fromEntries(Object.entries(all).filter(([id]) => !gone.has(id)));
  const groups = groupIdsOf(root);
  return {
    ...rest,
    grid: { ...grid, root },
    panels,
    ...(typeof activeGroup === "string" && groups.has(activeGroup) ? { activeGroup } : {}),
  };
}

/** A node of the arrangement's grid without the panels gone, or `undefined` when nothing of it is left. */
function pruned(node: unknown, gone: ReadonlySet<string>): unknown {
  if (!isRecord(node)) return node;
  const { type, data } = node;
  const { views: all, activeView } = isRecord(data) ? data : {};
  if (type === "leaf" && isRecord(data) && Array.isArray(all)) {
    const views = all.filter((view) => typeof view !== "string" || !gone.has(view));
    if (views.length === 0) return undefined;
    const kept = typeof activeView === "string" && !gone.has(activeView);
    return { ...node, data: { ...data, views, activeView: kept ? activeView : views[0] } };
  }
  if (type === "branch" && Array.isArray(data)) {
    const children = data
      .map((child) => pruned(child, gone))
      .filter((child) => child !== undefined);
    return children.length === 0 ? undefined : { ...node, data: children };
  }
  return node;
}

function groupIdsOf(node: unknown): ReadonlySet<string> {
  if (!isRecord(node)) return new Set();
  const { type, data } = node;
  const { id } = isRecord(data) ? data : {};
  if (type === "leaf" && typeof id === "string") return new Set([id]);
  if (type === "branch" && Array.isArray(data))
    return new Set(data.flatMap((child) => [...groupIdsOf(child)]));
  return new Set();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Storage can be full or switched off. The page works without it, so a failure is let go. */
export function saveLayout(preferences: Preferences, layout: unknown, chat = false): void {
  try {
    preferences.setItem(keyOf(chat), JSON.stringify(layout));
  } catch {}
}

export function forgetLayout(preferences: Preferences, chat = false): void {
  try {
    preferences.removeItem(keyOf(chat));
  } catch {}
}
