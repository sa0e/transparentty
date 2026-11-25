/**
 * Where the reader was in each session, kept by the window while it runs: the
 * agent shown, and where the Agent panel was scrolled to. Opening another
 * session starts the page over (ADR-0027), so without these a session opened
 * again showed its first agent from the top, then jumped to the end. They are
 * kept in memory only, never in the window's storage, and are no events: like
 * the agent chosen, they are how the log is looked at, not what happened.
 */

import type { AgentEvent, EventId } from "../../src/core/agent-event.ts";
import { isAtEnd, type Resume, type ScrollPosition } from "./follow.ts";

/** Where the Agent panel was in a session: showing which agent, how far down, and the newest event the page held then. */
export type KeptScroll = {
  readonly conversation: EventId;
  readonly top: number;
  readonly atEnd: boolean;
  readonly upTo: EventId;
};

/** What the reader left a session at. */
export type Place = {
  readonly conversation?: EventId;
  readonly scroll?: KeptScroll;
};

/** Each session's place, by the session's name: one for the window, made by the page's root. */
export type Places = Map<string, Place>;

export function createPlaces(): Places {
  return new Map();
}

/** The open session's name, once the log says it began. */
export function applySessionNameEvent(
  session: string | undefined,
  event: AgentEvent,
): string | undefined {
  return event.kind === "session_started" ? event.session : session;
}

/** Keeps the agent chosen in a session. */
export function keepAgent(places: Places, session: string, conversation: EventId): void {
  places.set(session, { ...places.get(session), conversation });
}

/** Keeps where the Agent panel is in a session, and the newest event the page holds now. */
export function keepScroll(
  places: Places,
  session: string,
  conversation: EventId,
  position: ScrollPosition,
  upTo: EventId,
): void {
  const scroll = { conversation, top: position.scrollTop, atEnd: isAtEnd(position), upTo };
  places.set(session, { ...places.get(session), scroll });
}

/**
 * Where to put the Agent panel back after the page started over: nowhere when
 * it was at the end, which it follows anyway, or when it shows another agent
 * now; else its old top, ready once the log is held again as far as it was.
 */
export function resumeOf(
  kept: KeptScroll | undefined,
  shown: EventId | undefined,
  held: EventId,
): Resume | undefined {
  if (kept === undefined || kept.atEnd || kept.conversation !== shown) return undefined;
  return { top: kept.top, ready: held >= kept.upTo };
}
