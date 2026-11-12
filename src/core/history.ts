/**
 * The conversation so far, worked out from the event log (ADR-0013).
 *
 * The log is the only record. The history is a reading of it, as a fold:
 *
 *   events.reduce(applyHistoryEvent, EMPTY_HISTORY)
 *
 * It is the record of what was said, not what is sent to a model. A reply
 * that failed or was cut off stays in it as far as it arrived, marked as
 * failed. Which of these messages go into the next request is decided in a
 * step of its own.
 *
 * A reply does not yet name the prompt it answers, so it is taken to follow
 * the events before it, in the order the log has them.
 */

import { applyStreamEvent, EMPTY_DRAFT, type ReplyDraft } from "./accumulator.ts";
import type {
  AgentEvent,
  ErrorDescription,
  EventId,
  PromptSource,
  UsageReport,
} from "./agent-event.ts";
import type { AssistantBlock } from "./reply.ts";

/**
 * One piece of a message. Its `id` is the id of the event that started it: a
 * prompt's `prompt_submitted` event, or a reply block's `block_start` event.
 * The id never changes, and no two blocks share one.
 */
export type HistoryBlock = AssistantBlock & { readonly id: EventId };

/** What became of a reply. `arriving` means its events are still coming in. */
export type ReplyOutcome =
  | { readonly status: "arriving" }
  | { readonly status: "completed"; readonly stopReason: string; readonly usage: UsageReport }
  /** No whole reply was obtained. The message holds what had arrived, which may be nothing. */
  | { readonly status: "failed"; readonly error: ErrorDescription };

/** A prompt. Its id is that of its `prompt_submitted` event, and its one block has the same id. */
export type UserMessage = {
  readonly role: "user";
  readonly id: EventId;
  readonly blocks: readonly HistoryBlock[];
  readonly source: PromptSource;
};

/**
 * A reply, whole or not. Its id is that of the first event recorded for it:
 * its first `reply` event, or its `reply_failed` or `reply_completed` event
 * when nothing arrived before that.
 */
export type AssistantMessage = {
  readonly role: "assistant";
  readonly id: EventId;
  /** In the order the reply has them. */
  readonly blocks: readonly HistoryBlock[];
  readonly outcome: ReplyOutcome;
};

export type Message = UserMessage | AssistantMessage;

export type History = {
  /** In the order the log recorded them. */
  readonly messages: readonly Message[];
  /** The reply that is arriving, if one is: what the next `reply` event is folded into. */
  readonly open: OpenReply | undefined;
};

/** What has to be remembered about a reply between two of its events. */
type OpenReply = {
  /** The id of the assistant message this reply is. */
  readonly id: EventId;
  readonly draft: ReplyDraft;
  /** For each block of the draft, by its index, the id of the event that started it. */
  readonly starts: ReadonlyMap<number, EventId>;
};

export const EMPTY_HISTORY: History = { messages: [], open: undefined };

/** The history a list of events gives, in one go. */
export function historyOf(events: readonly AgentEvent[]): History {
  return events.reduce(applyHistoryEvent, EMPTY_HISTORY);
}

/**
 * The history after one more event. Never throws, and returns the history it
 * was given, the same object, for every kind of event that says nothing new.
 */
export function applyHistoryEvent(history: History, event: AgentEvent): History {
  switch (event.kind) {
    case "prompt_submitted": {
      const { id, text, source } = event;
      const prompt: UserMessage = {
        role: "user",
        id,
        blocks: [{ id, type: "text", text }],
        source,
      };
      return { ...history, messages: [...history.messages, prompt] };
    }
    case "reply": {
      const open = history.open ?? { id: event.id, draft: EMPTY_DRAFT, starts: new Map() };
      const draft = fold(open.draft, event);
      // A block that is in the draft now and was not before was started by this event.
      const starts = new Map(open.starts);
      for (const index of draft.blocks.keys()) if (!starts.has(index)) starts.set(index, event.id);
      const next: OpenReply = { id: open.id, draft, starts };
      return { messages: withReply(history, next, { status: "arriving" }), open: next };
    }
    case "reply_completed": {
      const { stopReason, usage } = event;
      return close(history, event.id, { status: "completed", stopReason, usage });
    }
    case "reply_failed":
      return close(history, event.id, { status: "failed", error: event.error });
    default:
      return history;
  }
}

/**
 * An event that cannot follow what the draft holds leaves the draft as it was.
 * The agent hit the same error when the event arrived, and records it as `reply_failed`.
 */
function fold(draft: ReplyDraft, event: Extract<AgentEvent, { kind: "reply" }>): ReplyDraft {
  try {
    return applyStreamEvent(draft, event.event);
  } catch {
    return draft;
  }
}

/** Ends the reply that is arriving. With none arriving, the outcome is a message of its own with no blocks. */
function close(history: History, id: EventId, outcome: ReplyOutcome): History {
  const open = history.open ?? { id, draft: EMPTY_DRAFT, starts: new Map() };
  return { messages: withReply(history, open, outcome), open: undefined };
}

/** The messages with this reply as it now stands: put in place of its earlier state, or added at the end. */
function withReply(history: History, reply: OpenReply, outcome: ReplyOutcome): readonly Message[] {
  const blocks = [...reply.draft.blocks]
    .sort(([a], [b]) => a - b)
    // Every block of a draft has a start recorded; the message's id only satisfies the type.
    .map(([index, block]): HistoryBlock => ({ ...block, id: reply.starts.get(index) ?? reply.id }));
  const message: AssistantMessage = { role: "assistant", id: reply.id, blocks, outcome };
  if (history.open === undefined) return [...history.messages, message];
  return history.messages.map((earlier) =>
    earlier.role === "assistant" && earlier.id === reply.id ? message : earlier,
  );
}
