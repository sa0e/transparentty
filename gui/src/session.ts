import { createContext, useContext } from "react";
import type { EventId } from "../../src/core/agent-event.ts";
import type { DesktopBridge } from "./desktop.ts";
import type { EventStore } from "./event-store.ts";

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
  /** The desktop window's bridge, for what only the window can do, such as its folder dialog; absent in a browser. */
  readonly desktop: DesktopBridge | undefined;
};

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
