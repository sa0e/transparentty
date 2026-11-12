/**
 * What the conversation panel shows, computed from the event log.
 *
 * This is the panel's view model: `applyAgentEvent` is a pure step function,
 * and the conversation after any number of events is their fold. It holds no
 * display text; the component words things.
 */

import { applyStreamEvent, EMPTY_DRAFT, type ReplyDraft } from "../../src/core/accumulator.ts";
import type {
  AgentEvent,
  ErrorDescription,
  EventId,
  UsageReport,
} from "../../src/core/agent-event.ts";
import type { AssistantBlock } from "../../src/core/reply.ts";

export type Outcome =
  | { readonly status: "arriving" }
  | { readonly status: "completed"; readonly stopReason: string; readonly usage: UsageReport }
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
  /** The id of the event that opened the turn. */
  readonly id: EventId;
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

export type Conversation = { readonly turns: readonly Turn[] };

export const EMPTY_CONVERSATION: Conversation = { turns: [] };

/** The conversation after one more event. Kinds this panel does not show return it unchanged. */
export function applyAgentEvent(conversation: Conversation, event: AgentEvent): Conversation {
  switch (event.kind) {
    case "prompt_submitted":
      return { turns: [...conversation.turns, openTurn(event.id, event.text)] };
    case "reply":
      return onOpenTurn(conversation, event.id, (turn) => ({
        ...turn,
        draft: fold(turn.draft, event),
        unrecognizedEvents: turn.unrecognizedEvents + (event.event.type === "unrecognized" ? 1 : 0),
      }));
    case "reply_completed": {
      const { stopReason, usage } = event;
      return onOpenTurn(conversation, event.id, (turn) => ({
        ...turn,
        outcome: { status: "completed", stopReason, usage },
      }));
    }
    case "reply_failed":
      return onOpenTurn(conversation, event.id, (turn) => ({
        ...turn,
        outcome: { status: "failed", error: event.error },
      }));
    case "retry_scheduled": {
      const { attempt, maxAttempts, waitMs, waitFrom, error } = event;
      const retry: Retry = { attempt, maxAttempts, waitMs, waitFrom, error };
      return onOpenTurn(conversation, event.id, (turn) => ({
        ...turn,
        retries: [...turn.retries, retry],
        waiting: true,
      }));
    }
    case "wire_request_sent": {
      // The next attempt is on its way, so the wait is over.
      const last = conversation.turns.at(-1);
      if (last === undefined || !last.waiting) return conversation;
      return { turns: [...conversation.turns.slice(0, -1), { ...last, waiting: false }] };
    }
    case "reply_cancelled":
      return onOpenTurn(conversation, event.id, (turn) => ({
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
    prompt,
    draft: EMPTY_DRAFT,
    outcome: { status: "arriving" },
    retries: [],
    waiting: false,
    unrecognizedEvents: 0,
  };
}

/** Changes the turn a reply is arriving for, opening one without a prompt if there is none. */
function onOpenTurn(
  conversation: Conversation,
  id: EventId,
  change: (turn: Turn) => Turn,
): Conversation {
  const last = conversation.turns.at(-1);
  const isOpen = last !== undefined && last.outcome.status === "arriving";
  const earlier = isOpen ? conversation.turns.slice(0, -1) : conversation.turns;
  return { turns: [...earlier, change(isOpen ? last : openTurn(id, undefined))] };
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
