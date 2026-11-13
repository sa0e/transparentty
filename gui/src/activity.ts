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
  /** The open calls that were asked to stop. */
  readonly stopping: ReadonlySet<EventId>;
  /** The open calls that are waiting to be sent again: nothing of theirs is on the wire. */
  readonly waiting: ReadonlySet<EventId>;
  /** The prompt each open call answers, which is what a request to stop names. */
  readonly promptOf: ReadonlyMap<EventId, EventId | undefined>;
};

export const NO_ACTIVITY: Activity = {
  open: new Set(),
  stopping: new Set(),
  waiting: new Set(),
  promptOf: new Map(),
};

/** The activity after one more event. An event that says nothing new returns the activity it was given. */
export function applyActivityEvent(activity: Activity, event: AgentEvent): Activity {
  switch (event.kind) {
    case "model_call_started":
      return {
        ...activity,
        open: new Set(activity.open).add(event.id),
        promptOf: new Map(activity.promptOf).set(event.id, event.parent),
      };
    case "cancel_requested": {
      // A request to stop names a prompt; one that names none is taken to be about every open call.
      const asked = [...activity.open].filter(
        (call) =>
          !activity.stopping.has(call) &&
          (event.parent === undefined || activity.promptOf.get(call) === event.parent),
      );
      return asked.length === 0
        ? activity
        : { ...activity, stopping: new Set([...activity.stopping, ...asked]) };
    }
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
      const call = event.parent;
      if (call === undefined || !activity.open.has(call)) return activity;
      const promptOf = new Map(activity.promptOf);
      promptOf.delete(call);
      return {
        open: without(activity.open, call),
        stopping: without(activity.stopping, call),
        waiting: without(activity.waiting, call),
        promptOf,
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
 * - `stopping`: every open call was asked to stop, and none has its outcome in the log yet.
 */
export type ActivityStatus = "idle" | "working" | "retrying" | "stopping";

export function statusOf(activity: Activity): ActivityStatus {
  if (activity.open.size === 0) return "idle";
  if (activity.stopping.size === activity.open.size) return "stopping";
  // With several calls open, one that is on the wire makes the agent working.
  return activity.waiting.size === activity.open.size ? "retrying" : "working";
}

/** The same activity with only the calls `keep` says yes to: one conversation's, say. */
export function activityOf(activity: Activity, keep: (call: EventId) => boolean): Activity {
  const only = (set: ReadonlySet<EventId>) => new Set([...set].filter(keep));
  return {
    open: only(activity.open),
    stopping: only(activity.stopping),
    waiting: only(activity.waiting),
    promptOf: new Map([...activity.promptOf].filter(([call]) => keep(call))),
  };
}

function without(set: ReadonlySet<EventId>, id: EventId): ReadonlySet<EventId> {
  const rest = new Set(set);
  rest.delete(id);
  return rest;
}
