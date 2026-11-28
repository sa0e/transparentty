/**
 * The strip of session tabs above the panels (ADR-0028): every saved session
 * on this side of the switch (ADR-0054), by when it started, oldest first,
 * then a tab for a new session.
 *
 * Which sessions are saved comes from `GET /sessions`, read each time the page
 * starts over. The open session's tab is drawn from the page's own log
 * instead, so it follows the session as it goes: it appears once the session
 * begins, and its title once its first prompt is sent.
 *
 * Like the other view models these are pure functions and hold no display text.
 */

import type { AgentEvent, EventId, ShowTry } from "../../src/core/agent-event.ts";
import type { Command } from "../../src/core/command.ts";
import { type SessionSummary, titleOf } from "../../src/core/session.ts";

/** What the page's log says about the session open in the agent. */
export type OpenSession = {
  /** Its name once it has begun; `undefined` while it holds no conversation and has no file. */
  readonly session: string | undefined;
  /** The title its first turn gave it (ADR-0059), else its first prompt made into a title as the agent makes it; empty until there is one. */
  readonly title: string;
  readonly conversations: number;
  /** When the log's first event was recorded; `undefined` before there is one. */
  readonly started: number | undefined;
  /** The folder it works in, as its tools were last recorded for (ADR-0034). */
  readonly folder?: string;
  /** It is a chat (ADR-0054): the strip then lists chats only. */
  readonly chat?: true;
  /** The name the user gave it (ADR-0057), which names its tab before its first prompt does. */
  readonly name?: string;
};

export const NO_SESSION: OpenSession = {
  session: undefined,
  title: "",
  conversations: 0,
  started: undefined,
};

export function applyOpenSessionEvent(open: OpenSession, event: AgentEvent): OpenSession {
  const started = open.started ?? event.time;
  switch (event.kind) {
    // Recorded when the session begins, and again each time it is opened, with its name.
    case "session_started":
      return named({ ...open, started, session: event.session }, event.name);
    case "session_renamed":
      if (event.session !== open.session) return { ...open, started };
      return named({ ...open, started }, event.name);
    case "conversation_started":
      return { ...open, started, conversations: open.conversations + 1 };
    case "tools_available":
    case "session_folder_gone":
      return { ...open, started, folder: event.folder };
    case "chat_opened":
      return { ...open, started, chat: true };
    case "prompt_submitted":
      return { ...open, started, title: open.title === "" ? titleOf(event.text) : open.title };
    // The title the first turn gave the session names it in place of its first prompt (ADR-0059).
    case "session_titled":
      return { ...open, started, title: event.title };
    default:
      return started === open.started ? open : { ...open, started };
  }
}

/** The open session with the name given, or with none. */
function named(open: OpenSession, name: string | undefined): OpenSession {
  const { name: _old, ...rest } = open;
  return name === undefined ? rest : { ...rest, name };
}

/** Counts every session closed, reopened, deleted or renamed, so the strip and the Closed menu are read again after each. */
export function applySessionListEvent(count: number, event: AgentEvent): number {
  return event.kind === "session_archived" ||
    event.kind === "session_unarchived" ||
    event.kind === "session_deleted" ||
    event.kind === "session_renamed"
    ? count + 1
    : count;
}

/** What came of an asking to show a session's file (ADR-0033): `selected` absent when nothing could show it. */
export type ShowOutcome = { readonly selected?: boolean; readonly tries: readonly ShowTry[] };

export const NO_OUTCOMES: ReadonlyMap<EventId, ShowOutcome> = new Map();

/** Keeps what came of each asking to show a file, by the asking's id, so the page can say what came of its own. */
export function applyShowEvent(
  outcomes: ReadonlyMap<EventId, ShowOutcome>,
  event: AgentEvent,
): ReadonlyMap<EventId, ShowOutcome> {
  if (event.parent === undefined) return outcomes;
  if (event.kind === "file_shown") {
    return new Map(outcomes).set(event.parent, { selected: event.selected, tries: event.tries });
  }
  if (event.kind === "file_not_shown") {
    return new Map(outcomes).set(event.parent, { tries: event.tries });
  }
  return outcomes;
}

/**
 * One tab of the strip. `open` marks the session the agent has open; `folder`
 * is the one it works in (ADR-0034), known for a new session only while it
 * is the one open.
 */
export type SessionTab =
  | { readonly kind: "new"; readonly open: boolean; readonly folder?: string }
  | {
      readonly kind: "saved";
      readonly session: string;
      readonly title: string;
      readonly conversations: number;
      readonly started: number;
      readonly open: boolean;
      /** Its file cannot be read back, so opening it is refused. */
      readonly unreadable: boolean;
      readonly folder?: string;
      /** The name the user gave it (ADR-0057). */
      readonly name?: string;
    };

/**
 * The tabs in the order they are drawn: every session by when it started,
 * oldest first, then the new session's last, on the right as a browser's new
 * tab is (the owner's choice, G2 increment 5). A session that begins in the
 * new tab then takes the place beside it. Not by when it was last used, which
 * is the list's own order: opening a session uses it, and its tab would jump
 * under the pointer.
 */
export function tabsOf(saved: readonly SessionSummary[], open: OpenSession): readonly SessionTab[] {
  const tabs: Extract<SessionTab, { kind: "saved" }>[] = saved
    .filter((summary) => summary.session !== open.session && onSide(summary, open.chat === true))
    .map(({ session, title, conversations, started, unreadable, folder, name }) => ({
      kind: "saved",
      session,
      title,
      conversations,
      started,
      open: false,
      unreadable: unreadable === true,
      ...(folder === undefined ? {} : { folder }),
      ...(name === undefined ? {} : { name }),
    }));
  if (open.session !== undefined) {
    tabs.push({
      kind: "saved",
      session: open.session,
      title: open.title,
      conversations: open.conversations,
      started: open.started ?? 0,
      open: true,
      unreadable: false,
      ...(open.folder === undefined ? {} : { folder: open.folder }),
      ...(open.name === undefined ? {} : { name: open.name }),
    });
  }
  tabs.sort((one, other) => one.started - other.started);
  const isNew = open.session === undefined;
  return [
    ...tabs,
    {
      kind: "new",
      open: isNew,
      ...(isNew && open.folder !== undefined ? { folder: open.folder } : {}),
    },
  ];
}

/** Whether a saved session belongs on this side of the switch (ADR-0054): chats on Chat, the rest on Code. */
export function onSide(summary: Pick<SessionSummary, "chat">, chat: boolean): boolean {
  return (summary.chat === true) === chat;
}

/**
 * What a click on the other side of the switch sends (ADR-0054): the session
 * of that side used last, as the list gives them newest first, or a new one
 * when it has none that can be read.
 */
export function sideCommandOf(saved: readonly SessionSummary[], chat: boolean): Command {
  const latest = saved.find((summary) => onSide(summary, chat) && summary.unreadable !== true);
  if (latest !== undefined) return { kind: "open_session", session: latest.session };
  return { kind: chat ? "new_chat" : "new_session" };
}
