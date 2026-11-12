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
};

export const NO_ACTIVITY: Activity = { open: new Set(), stopping: false };

/** The activity after one more event. An event that says nothing new returns the activity it was given. */
export function applyActivityEvent(activity: Activity, event: AgentEvent): Activity {
  switch (event.kind) {
    case "model_call_started":
      return { ...activity, open: new Set(activity.open).add(event.id) };
    case "cancel_requested":
      return activity.open.size === 0 || activity.stopping
        ? activity
        : { ...activity, stopping: true };
    case "reply_completed":
    case "reply_failed":
    case "reply_cancelled": {
      if (event.parent === undefined || !activity.open.has(event.parent)) return activity;
      const open = new Set(activity.open);
      open.delete(event.parent);
      return { open, stopping: activity.stopping && open.size > 0 };
    }
    default:
      return activity;
  }
}

/**
 * - `idle`: no model call is open. A prompt can be sent.
 * - `working`: a reply is being awaited or is arriving. It can be stopped.
 * - `stopping`: it was asked to stop, and its outcome is not in the log yet.
 */
export type ActivityStatus = "idle" | "working" | "stopping";

export function statusOf(activity: Activity): ActivityStatus {
  if (activity.open.size === 0) return "idle";
  return activity.stopping ? "stopping" : "working";
}
