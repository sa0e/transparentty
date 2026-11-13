/**
 * What the conversation panel shows, computed from the event log.
 *
 * This is the panel's view model: `applyAgentEvent` is a pure step function,
 * and the conversation after any number of events is their fold. It holds no
 * display text; the component words things.
 *
 * A turn is a prompt and the reply to it. A reply's events name their model
 * call, and the call names its prompt (ADR-0014), which is how a reply finds
 * its turn while another conversation's reply is arriving too. Events that
 * name no call go to the newest turn that is still open.
 */

import { applyStreamEvent, EMPTY_DRAFT, type ReplyDraft } from "../../src/core/accumulator.ts";
import type {
  AgentEvent,
  ErrorDescription,
  EventId,
  UsageReport,
} from "../../src/core/agent-event.ts";
import type { History } from "../../src/core/history.ts";
import type { AssistantBlock, StopKind } from "../../src/core/reply.ts";

export type Outcome =
  | { readonly status: "arriving" }
  | {
      readonly status: "completed";
      readonly stop: StopKind;
      readonly stopReason: string;
      readonly usage: UsageReport;
    }
  | { readonly status: "failed"; readonly error: ErrorDescription }
  /** Stopped on request. What had arrived stays in the draft. */
  | { readonly status: "cancelled" };

/** An attempt that failed and is to be made again, as its `retry_scheduled` event recorded it. */
export type Retry = Pick<
  Extract<AgentEvent, { kind: "retry_scheduled" }>,
  "attempt" | "maxAttempts" | "waitMs" | "waitFrom" | "error"
>;

/** One prompt and the reply to it, as far as it has arrived. */
export type Turn = {
  /** The id of the event that opened the turn: its prompt's, when it has one. */
  readonly id: EventId;
  /** The newest model call made for it. `undefined` before one was started. */
  readonly call: EventId | undefined;
  /** `undefined` when the log holds a reply with no prompt before it. */
  readonly prompt: string | undefined;
  readonly draft: ReplyDraft;
  readonly outcome: Outcome;
  /** The attempts that failed before the reply, or before the failure that ended the turn. */
  readonly retries: readonly Retry[];
  /** Whether the turn is between two attempts: one failed, and the next has not been sent. */
  readonly waiting: boolean;
  /** Stream events the harness could not translate. Counted, so they do not pass unseen. */
  readonly unrecognizedEvents: number;
};

export type Conversation = {
  readonly turns: readonly Turn[];
  /** For each model call, the id of the turn it answers. */
  readonly turnOfCall: ReadonlyMap<EventId, EventId>;
};

export const EMPTY_CONVERSATION: Conversation = { turns: [], turnOfCall: new Map() };

/** The conversation after one more event. Kinds this panel does not show return it unchanged. */
export function applyAgentEvent(conversation: Conversation, event: AgentEvent): Conversation {
  switch (event.kind) {
    case "prompt_submitted":
      return { ...conversation, turns: [...conversation.turns, openTurn(event.id, event.text)] };
    case "model_call_started": {
      const prompt = event.parent;
      const at = conversation.turns.findIndex((turn) => turn.id === prompt);
      const turn = conversation.turns[at];
      if (prompt === undefined || turn === undefined) return conversation;
      return {
        turns: conversation.turns.with(at, { ...turn, call: event.id }),
        turnOfCall: new Map(conversation.turnOfCall).set(event.id, prompt),
      };
    }
    case "reply":
      return onTurn(conversation, event, (turn) => ({
        ...turn,
        draft: fold(turn.draft, event),
        unrecognizedEvents: turn.unrecognizedEvents + (event.event.type === "unrecognized" ? 1 : 0),
      }));
    case "reply_completed": {
      const { stop, stopReason, usage } = event;
      return onTurn(conversation, event, (turn) => ({
        ...turn,
        outcome: { status: "completed", stop, stopReason, usage },
      }));
    }
    case "reply_failed":
      return onTurn(conversation, event, (turn) => ({
        ...turn,
        outcome: { status: "failed", error: event.error },
      }));
    case "retry_scheduled": {
      const { attempt, maxAttempts, waitMs, waitFrom, error } = event;
      const retry: Retry = { attempt, maxAttempts, waitMs, waitFrom, error };
      return onTurn(conversation, event, (turn) => ({
        ...turn,
        retries: [...turn.retries, retry],
        waiting: true,
      }));
    }
    case "wire_request_sent": {
      // The next attempt is on its way, so the wait is over.
      const id = event.parent === undefined ? undefined : conversation.turnOfCall.get(event.parent);
      const at =
        id === undefined
          ? conversation.turns.length - 1
          : conversation.turns.findIndex((turn) => turn.id === id);
      const turn = conversation.turns[at];
      if (turn === undefined || !turn.waiting) return conversation;
      return { ...conversation, turns: conversation.turns.with(at, { ...turn, waiting: false }) };
    }
    case "reply_cancelled":
      return onTurn(conversation, event, (turn) => ({
        ...turn,
        outcome: { status: "cancelled" },
      }));
    default:
      return conversation;
  }
}

/** A turn's blocks in the order the reply has them. */
export function blocksOf(turn: Turn): readonly AssistantBlock[] {
  return [...turn.draft.blocks].sort(([a], [b]) => a - b).map(([, block]) => block);
}

function openTurn(id: EventId, prompt: string | undefined): Turn {
  return {
    id,
    call: undefined,
    prompt,
    draft: EMPTY_DRAFT,
    outcome: { status: "arriving" },
    retries: [],
    waiting: false,
    unrecognizedEvents: 0,
  };
}

/**
 * Changes the turn of the call the event names. An event that names no call
 * the panel knows goes to the newest turn if it is open, or opens one without
 * a prompt.
 */
function onTurn(
  conversation: Conversation,
  event: AgentEvent,
  change: (turn: Turn) => Turn,
): Conversation {
  const id = event.parent === undefined ? undefined : conversation.turnOfCall.get(event.parent);
  const at = id === undefined ? -1 : conversation.turns.findIndex((turn) => turn.id === id);
  const known = conversation.turns[at];
  if (known !== undefined) {
    return { ...conversation, turns: conversation.turns.with(at, change(known)) };
  }
  const last = conversation.turns.at(-1);
  const isOpen = last !== undefined && last.outcome.status === "arriving";
  const earlier = isOpen ? conversation.turns.slice(0, -1) : conversation.turns;
  const turns = [...earlier, change(isOpen ? last : openTurn(event.id, undefined))];
  return { ...conversation, turns };
}

/** One turn as a conversation's line shows it. */
export type ShownTurn = {
  readonly turn: Turn;
  /** Whether its reply is in the line. A split after a prompt takes the prompt over without it. */
  readonly reply: boolean;
  /** Whether it was taken over from the conversation this one was split from. */
  readonly takenOver: boolean;
};

/**
 * The turns of one conversation's line: those taken over from where it was
 * split, then those said in it. `line` is core's history read for that
 * conversation (`lineOf`). With no conversation, as in a log made before
 * conversations existed, every turn is shown.
 */
export function turnsIn(
  conversation: Conversation,
  line: History,
  shown: EventId | undefined,
): readonly ShownTurn[] {
  if (shown === undefined) {
    return conversation.turns.map((turn) => ({ turn, reply: true, takenOver: false }));
  }
  const prompts = new Map(
    line.messages.flatMap((message) => (message.role === "user" ? [[message.id, message]] : [])),
  );
  const replies = new Set(
    line.messages.flatMap((message) =>
      message.role === "assistant" && message.call !== undefined ? [message.call] : [],
    ),
  );
  return conversation.turns.flatMap((turn) => {
    const prompt = prompts.get(turn.id);
    if (prompt === undefined) return [];
    const takenOver = prompt.conversation !== shown;
    const reply = !takenOver || (turn.call !== undefined && replies.has(turn.call));
    return [{ turn, reply, takenOver }];
  });
}

/**
 * An event that cannot follow what the draft holds leaves the draft as it
 * was. The agent hit the same error and reports it as `reply_failed`.
 */
function fold(draft: ReplyDraft, event: Extract<AgentEvent, { kind: "reply" }>): ReplyDraft {
  try {
    return applyStreamEvent(draft, event.event);
  } catch {
    return draft;
  }
}

/** What the shell's status line counts. */
export type Tally = { readonly events: number; readonly refused: number };

export const EMPTY_TALLY: Tally = { events: 0, refused: 0 };

export function count(tally: Tally, event: AgentEvent): Tally {
  return {
    events: tally.events + 1,
    refused: tally.refused + (event.kind === "server_request_refused" ? 1 : 0),
  };
}
