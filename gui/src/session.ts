import { createContext, useContext } from "react";
import type { EventId } from "../../src/core/agent-event.ts";
import type { ContentsPart } from "./contents.ts";
import type { DesktopBridge } from "./desktop.ts";
import type { EventStore } from "./event-store.ts";
import type { Preferences } from "./layout.ts";
import type { Places } from "./places.ts";

/** What every panel needs from the session it is shown in. */
export type Session = {
  /** The page's copy of the event log. A panel folds it into what it shows. */
  readonly store: EventStore;
  /** For sending commands. */
  readonly token: string;
  /**
   * The request the reader chose to look at, by the id of its
   * `wire_request_sent` event. One choice for every panel that shows a request.
   * `undefined` means the newest. It is how the log is looked at, so it stays
   * in the page and is not an event.
   */
  readonly chosenRequest: EventId | undefined;
  readonly chooseRequest: (request: EventId | undefined) => void;
  /**
   * The conversation the reader chose to look at, by the id of its
   * `conversation_started` event. Every panel but Events shows that one.
   * `undefined` means the first. Like the chosen request it stays in the page.
   */
  readonly chosenConversation: EventId | undefined;
  /** Chooses a conversation, and its newest request with it. */
  readonly chooseConversation: (conversation: EventId | undefined) => void;
  /**
   * The call the reader chose in the Calls panel, which the Agent panel
   * brings into view and marks. `undefined` when none is; choosing a
   * conversation clears it.
   */
  readonly chosenCall: ChosenCall | undefined;
  /** Chooses a call, and the conversation whose reply asked for it, at its newest request. */
  readonly chooseCall: (item: EventId, conversation: EventId | undefined) => void;
  /**
   * The part of an agent's context the Context panel shows (ADR-0053).
   * `undefined` until one is chosen; choosing a conversation keeps it.
   */
  readonly chosenPart: ContentsPart | undefined;
  /** Chooses a part, and the conversation it is of; `undefined` keeps the conversation as chosen. */
  readonly choosePart: (part: ContentsPart, conversation?: EventId) => void;
  /** The desktop window's bridge, for what only the window can do, such as its folder dialog; absent in a browser. */
  readonly desktop: DesktopBridge | undefined;
  /** The window's storage, for what the reader chose that outlasts a session, such as the last model picked. */
  readonly preferences: Preferences;
  /** Where the reader was in each session, which a session opened again comes back to (places.ts). */
  readonly places: Places;
};

/**
 * A call chosen, by the id of its block. A new object each time, so that
 * choosing the same call again brings it into view again.
 */
export type ChosenCall = { readonly item: EventId };

/** What the reader chose to look at: a request, a conversation, a call, a part of a context. */
export type Choices = {
  readonly request: EventId | undefined;
  readonly conversation: EventId | undefined;
  readonly call: ChosenCall | undefined;
  readonly part: ContentsPart | undefined;
};

export const NO_CHOICES: Choices = {
  request: undefined,
  conversation: undefined,
  call: undefined,
  part: undefined,
};

/**
 * A conversation chosen: a request or a call of the one left behind would
 * mean nothing in it. The part stays: every agent's context has the same parts.
 */
export function choosingConversation(
  conversation: EventId | undefined,
  part: ContentsPart | undefined = undefined,
): Choices {
  return { request: undefined, conversation, call: undefined, part };
}

/** A call chosen: the conversation whose reply asked for it, at its newest request, and the call. */
export function choosingCall(
  item: EventId,
  conversation: EventId | undefined,
  part: ContentsPart | undefined = undefined,
): Choices {
  return { request: undefined, conversation, call: { item }, part };
}

/** A part chosen: of the conversation chosen already, or of another, which is then chosen with it. */
export function choosingPart(
  now: Choices,
  part: ContentsPart,
  conversation: EventId | undefined,
): Choices {
  return conversation === undefined || conversation === now.conversation
    ? { ...now, part }
    : choosingConversation(conversation, part);
}

/**
 * Hands the session to the panels without passing it through the docking
 * library, which keeps what it is given in the saved layout. In WPF terms it
 * is an inherited `DataContext`.
 */
export const SessionContext = createContext<Session | undefined>(undefined);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (session === undefined) throw new Error("A panel was drawn outside a session");
  return session;
}
