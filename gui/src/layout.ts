/**
 * Which panels exist, where each opens, and where the arrangement is kept.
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
  | "context"
  | "history"
  | "conversations"
  | "tools"
  | "rules"
  | "prompts"
  | "agents";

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
  { id: "context", title: "Context", opensAt: { beside: "inspector", direction: "within" } },
  // What every request offers, beside what the requests held.
  { id: "tools", title: "Tools", opensAt: { beside: "inspector", direction: "within" } },
  // What decides a call before it waits, beside the tools the rules name.
  { id: "rules", title: "Rules", opensAt: { beside: "inspector", direction: "within" } },
  // What every new conversation is told, beside the rules that decide its calls (ADR-0030).
  { id: "prompts", title: "Prompts", opensAt: { beside: "inspector", direction: "within" } },
  // The agents you keep, beside the prompts they name (ADR-0030).
  { id: "agents", title: "Profiles", opensAt: { beside: "inspector", direction: "within" } },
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

/** The part of the browser's `localStorage` this needs, so tests can pass a stand-in. */
export type Preferences = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

/** The number changes when a saved arrangement can no longer be read by a newer page. */
const KEY = "transparentty.layout.1";

/**
 * The arrangement saved earlier, or `undefined` when there is none or it
 * cannot be read. What it holds is the docking library's business; whoever
 * restores it must be ready for it not to fit.
 */
export function savedLayout(preferences: Preferences): unknown {
  try {
    const saved = preferences.getItem(KEY);
    return saved === null ? undefined : (JSON.parse(saved) as unknown);
  } catch {
    return undefined; // storage is switched off, or what it holds is damaged
  }
}

/** Storage can be full or switched off. The page works without it, so a failure is let go. */
export function saveLayout(preferences: Preferences, layout: unknown): void {
  try {
    preferences.setItem(KEY, JSON.stringify(layout));
  } catch {}
}

export function forgetLayout(preferences: Preferences): void {
  try {
    preferences.removeItem(KEY);
  } catch {}
}
