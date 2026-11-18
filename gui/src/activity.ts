/**
 * Whether the agent is answering a prompt, computed from the event log.
 *
 * A model call is open from its `model_call_started` event until an outcome
 * names it as its parent (ADR-0014). A reply that completes asking for tools
 * leaves its call open while the tools run (ADR-0023): until the prompt's
 * next round begins, a run ends after a stop, a call is skipped, or the
 * prompt reaches its limit of rounds. The page works this out itself and is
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
  /** The open calls whose reply holds a tool call, so that a stop for tools leaves them open. */
  readonly asking: ReadonlySet<EventId>;
  /** Each tool run, by its `tool_run_started` event, to the call whose reply asked for it. */
  readonly runs: ReadonlyMap<EventId, EventId>;
  /** Each wait for the user that is open, by its `permission_asked` event, to the call whose reply asked. */
  readonly asks: ReadonlyMap<EventId, EventId>;
  /** Each wait for answers that is open, by its `question_asked` event: its run, and the call whose reply asked. */
  readonly questions: ReadonlyMap<EventId, { readonly run: EventId; readonly call: EventId }>;
};

export const NO_ACTIVITY: Activity = {
  open: new Set(),
  stopping: new Set(),
  waiting: new Set(),
  promptOf: new Map(),
  asking: new Set(),
  runs: new Map(),
  asks: new Map(),
  questions: new Map(),
};

/** The activity after one more event. An event that says nothing new returns the activity it was given. */
export function applyActivityEvent(activity: Activity, event: AgentEvent): Activity {
  switch (event.kind) {
    case "model_call_started": {
      // A prompt's next round ends its last: the tools that round asked for have run.
      const earlier = [...activity.open].filter(
        (call) => activity.promptOf.get(call) === event.parent,
      );
      const rest = earlier.reduce(closed, activity);
      return {
        ...rest,
        open: new Set(rest.open).add(event.id),
        promptOf: new Map(rest.promptOf).set(event.id, event.parent),
      };
    }
    case "reply": {
      const { parent: call, event: step } = event;
      const asks = step.type === "block_start" && step.block.type === "tool_call";
      return call === undefined || !asks || !activity.open.has(call) || activity.asking.has(call)
        ? activity
        : { ...activity, asking: new Set(activity.asking).add(call) };
    }
    case "permission_asked":
      return event.parent === undefined
        ? activity
        : { ...activity, asks: new Map(activity.asks).set(event.id, event.parent) };
    case "permission_answered":
      return event.parent === undefined || !activity.asks.has(event.parent)
        ? activity
        : { ...activity, asks: withoutKey(activity.asks, event.parent) };
    case "question_asked": {
      const run = event.parent;
      const call = run === undefined ? undefined : activity.runs.get(run);
      return run === undefined || call === undefined
        ? activity
        : { ...activity, questions: new Map(activity.questions).set(event.id, { run, call }) };
    }
    case "question_answered":
      return event.parent === undefined || !activity.questions.has(event.parent)
        ? activity
        : { ...activity, questions: withoutKey(activity.questions, event.parent) };
    case "tool_run_started":
      return event.parent === undefined
        ? activity
        : { ...activity, runs: new Map(activity.runs).set(event.id, event.parent) };
    case "tool_run_finished": {
      // A run that ends while its questions wait ends the wait, as a stop or the program's end does.
      const questions = new Map(
        [...activity.questions].filter(([, { run }]) => run !== event.parent),
      );
      const after =
        questions.size === activity.questions.size ? activity : { ...activity, questions };
      // A run that ends after a stop ends its turn; any other is followed by the next.
      const call = event.parent === undefined ? undefined : activity.runs.get(event.parent);
      return call !== undefined && activity.stopping.has(call) ? closed(after, call) : after;
    }
    case "tool_run_skipped": {
      // A stop ends a wait with no answer; the call's skip says so.
      const asks = new Map([...activity.asks].filter(([, call]) => call !== event.parent));
      const after = asks.size === activity.asks.size ? activity : { ...activity, asks };
      // A stop or the limit of rounds ends the turn; after a denial the loop goes on.
      if (event.reason === "denied" || event.reason === "nobody_to_ask") return after;
      return event.parent === undefined ? after : closed(after, event.parent);
    }
    case "round_limit_reached":
      return [...activity.open]
        .filter((call) => activity.promptOf.get(call) === event.parent)
        .reduce(closed, activity);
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
      // A reply that asks for tools keeps its call open while they run.
      return event.parent === undefined ||
        (event.stop === "tool" && activity.asking.has(event.parent))
        ? activity
        : closed(activity, event.parent);
    case "reply_failed":
    case "reply_cancelled":
      return event.parent === undefined ? activity : closed(activity, event.parent);
    default:
      return activity;
  }
}

/** The activity without this call: it has its outcome, or its turn went on or ended. */
function closed(activity: Activity, call: EventId): Activity {
  if (!activity.open.has(call)) return activity;
  const promptOf = new Map(activity.promptOf);
  promptOf.delete(call);
  return {
    ...activity,
    open: without(activity.open, call),
    stopping: without(activity.stopping, call),
    waiting: without(activity.waiting, call),
    asking: without(activity.asking, call),
    asks: new Map([...activity.asks].filter(([, asked]) => asked !== call)),
    questions: new Map([...activity.questions].filter(([, asked]) => asked.call !== call)),
    promptOf,
  };
}

/**
 * - `idle`: no model call is open. A prompt can be sent.
 * - `working`: a reply is being awaited or is arriving. It can be stopped.
 * - `retrying`: an attempt failed and the call is waiting to be sent again.
 *   Nothing is arriving. It can be stopped.
 * - `stopping`: every open call was asked to stop, and none has its outcome in the log yet.
 * - `waiting`: a call waits for the user to allow or deny it, or to answer its
 *   questions (ADR-0038). Nothing else moves until they do.
 */
export type ActivityStatus = "idle" | "working" | "retrying" | "stopping" | "waiting";

export function statusOf(activity: Activity): ActivityStatus {
  if (activity.open.size === 0) return "idle";
  if (activity.stopping.size === activity.open.size) return "stopping";
  if (activity.asks.size > 0 || activity.questions.size > 0) return "waiting";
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
    asking: only(activity.asking),
    runs: new Map([...activity.runs].filter(([, call]) => keep(call))),
    asks: new Map([...activity.asks].filter(([, call]) => keep(call))),
    questions: new Map([...activity.questions].filter(([, { call }]) => keep(call))),
  };
}

function withoutKey<V>(map: ReadonlyMap<EventId, V>, key: EventId): ReadonlyMap<EventId, V> {
  const rest = new Map(map);
  rest.delete(key);
  return rest;
}

function without(set: ReadonlySet<EventId>, id: EventId): ReadonlySet<EventId> {
  const rest = new Set(set);
  rest.delete(id);
  return rest;
}
