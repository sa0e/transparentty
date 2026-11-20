/**
 * What came of the links the user asked the agent to open (ADR-0045,
 * increment 2): only the ones nothing could open, by the asking's id, so the
 * reply whose link it was can say so. An opened link needs no word: the
 * browser shows it.
 */

import type { AgentEvent, EventId, ShowTry } from "../../src/core/agent-event.ts";

export const NO_LINKS_NOT_OPENED: ReadonlyMap<EventId, readonly ShowTry[]> = new Map();

export function applyLinkEvent(
  notOpened: ReadonlyMap<EventId, readonly ShowTry[]>,
  event: AgentEvent,
): ReadonlyMap<EventId, readonly ShowTry[]> {
  if (event.kind !== "link_not_opened" || event.parent === undefined) return notOpened;
  return new Map(notOpened).set(event.parent, event.tries);
}
