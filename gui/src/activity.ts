/**
 * Whether the agent is answering a prompt, computed from the event log.
 *
 * A model call is open from its `model_call_started` event until an outcome
 * names it as its parent (ADR-0014). The page works this out itself and is
 * told nothing else, so what it says is what the log says.
 *
 * It is what the log last said, not what the agent is doing now: a page that
 * has lost its connection keeps the last state it saw.
 *
 * Like the other view models this is a fold and holds no display text.
 */

import type { AgentEvent, EventId } from "../../src/core/agent-event.ts";

export type Activity = {
  /** The model calls that have started and have no outcome yet. */
  readonly open: ReadonlySet<EventId>;
  /** Whether a stop was asked for while a call was open, and one still is. */
  readonly stopping: boolean;
  /** The open calls that are waiting to be sent again: nothing of theirs is on the wire. */
  readonly waiting: ReadonlySet<EventId>;
};

export const NO_ACTIVITY: Activity = { open: new Set(), stopping: false, waiting: new Set() };

/** The activity after one more event. An event that says nothing new returns the activity it was given. */
export function applyActivityEvent(activity: Activity, event: AgentEvent): Activity {
  switch (event.kind) {
    case "model_call_started":
      return { ...activity, open: new Set(activity.open).add(event.id) };
    case "cancel_requested":
      return activity.open.size === 0 || activity.stopping
        ? activity
        : { ...activity, stopping: true };
    case "retry_scheduled":
      return event.parent === undefined || !activity.open.has(event.parent)
        ? activity
        : { ...activity, waiting: new Set(activity.waiting).add(event.parent) };
    case "wire_request_sent":
      // The next attempt is on its way, so the wait is over.
      return event.parent === undefined || !activity.waiting.has(event.parent)
        ? activity
        : { ...activity, waiting: without(activity.waiting, event.parent) };
    case "reply_completed":
    case "reply_failed":
    case "reply_cancelled": {
      if (event.parent === undefined || !activity.open.has(event.parent)) return activity;
      const open = without(activity.open, event.parent);
      return {
        open,
        stopping: activity.stopping && open.size > 0,
        waiting: without(activity.waiting, event.parent),
      };
    }
    default:
      return activity;
  }
}

/**
 * - `idle`: no model call is open. A prompt can be sent.
 * - `working`: a reply is being awaited or is arriving. It can be stopped.
 * - `retrying`: an attempt failed and the call is waiting to be sent again.
 *   Nothing is arriving. It can be stopped.
 * - `stopping`: it was asked to stop, and its outcome is not in the log yet.
 */
export type ActivityStatus = "idle" | "working" | "retrying" | "stopping";

export function statusOf(activity: Activity): ActivityStatus {
  if (activity.open.size === 0) return "idle";
  if (activity.stopping) return "stopping";
  // With several calls open, one that is on the wire makes the agent working.
  return activity.waiting.size === activity.open.size ? "retrying" : "working";
}

function without(set: ReadonlySet<EventId>, id: EventId): ReadonlySet<EventId> {
  const rest = new Set(set);
  rest.delete(id);
  return rest;
}
