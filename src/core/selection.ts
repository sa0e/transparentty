/**
 * The step from the history to what is sent: which of the conversation's
 * messages go into the next request.
 *
 * The history is the record of what was said. A request holds less: a reply
 * that failed or was cancelled is not sent back, nothing the user removed is
 * sent, and neither is anything that could not be put on the wire as it was.
 * This step decides, and it also reports what it left out and why, so that the
 * decision can be recorded.
 *
 * What the user removed is not in the history, which is never touched. It is
 * in the log as events of its own, read here by a fold (`applyEditEvent`),
 * one set for each conversation (ADR-0021).
 * Whether reasoning may go back is the provider's rule and not this
 * function's: it asks `judgeReasoning` with the policy it was given.
 */

import type { AgentEvent, Answerer, EventId } from "./agent-event.ts";
import type { History, HistoryBlock } from "./history.ts";
import type { ModelBlock, ModelMessage } from "./provider.ts";
import { judgeReasoning, type ReasoningPolicy } from "./reasoning.ts";

/**
 * Why something in the history is not in the request.
 *
 * - `failed`: the reply was not obtained whole. Its prompt is still sent.
 * - `cancelled`: the reply was stopped on request. Its prompt is still sent.
 * - `arriving`: the reply's events are still coming in.
 * - `removed`: the user took it out of what is sent.
 * - `unmodelled`: a block of a kind the harness does not model. Its content
 *   was not kept whole, so it cannot be sent back as it was.
 * - `unanswered`: a tool call whose result is not sent, because it has none
 *   or the user removed it. Anthropic refuses a call without its result
 *   (ADR-0023, decision 15).
 * - `unasked`: a tool result whose call is not sent. Anthropic refuses a
 *   result without its call.
 * - `unsigned`: reasoning with none of the provider's data that must go back
 *   with it, under a provider whose policy needs it.
 * - `unbound`: reasoning that no longer fits, because what stands before it
 *   is not what stood there when it was written.
 * - `not_sent_back`: reasoning, under a provider that never takes it back.
 * - `other_model`: reasoning that another provider or model wrote.
 * - `empty`: a message with nothing left in it to send.
 */
export type OmissionReason =
  | "failed"
  | "cancelled"
  | "arriving"
  | "removed"
  | "unmodelled"
  | "unanswered"
  | "unasked"
  | "unsigned"
  | "unbound"
  | "not_sent_back"
  | "other_model"
  | "empty";

/** One thing left out. `id` names a block, or a whole message when all of it was left out. */
export type Omission = { readonly id: EventId; readonly reason: OmissionReason };

export type Selection = {
  /** What to send, oldest first. */
  readonly messages: readonly ModelMessage[];
  /** The ids of the blocks in `messages`, in the order they are sent. */
  readonly sent: readonly EventId[];
  /** In the order the history has them. */
  readonly omitted: readonly Omission[];
};

/**
 * What the log holds, beside the history, that decides what one
 * conversation's next request holds: the items the user removed in it, and
 * what each model call sent, by the id of the call.
 */
export type ContextEdits = {
  readonly removed: ReadonlySet<EventId>;
  readonly sentByCall: ReadonlyMap<EventId, readonly EventId[]>;
};

export const NO_EDITS: ContextEdits = { removed: new Set(), sentByCall: new Map() };

/**
 * The same for every conversation: what was removed, by the conversation it
 * was removed in. `undefined` holds removals that name no conversation.
 */
export type EditRecord = {
  readonly removedIn: ReadonlyMap<EventId | undefined, ReadonlySet<EventId>>;
  readonly sentByCall: ReadonlyMap<EventId, readonly EventId[]>;
};

export const EMPTY_EDIT_RECORD: EditRecord = { removedIn: new Map(), sentByCall: new Map() };

/** What decides the next request of one conversation. */
export function editsIn(record: EditRecord, conversation: EventId | undefined): ContextEdits {
  return {
    removed: record.removedIn.get(conversation) ?? NO_EDITS.removed,
    sentByCall: record.sentByCall,
  };
}

/** The record after one more event. An event that says nothing new returns the record it was given. */
export function applyEditEvent(record: EditRecord, event: AgentEvent): EditRecord {
  switch (event.kind) {
    case "conversation_started":
      // A split begins with what its origin had thrown away of the line it takes over.
      return event.removed === undefined || event.removed.length === 0
        ? record
        : { ...record, removedIn: new Map(record.removedIn).set(event.id, new Set(event.removed)) };
    case "context_item_removed": {
      const removed = editsIn(record, event.parent).removed;
      if (removed.has(event.item)) return record;
      return withRemoved(record, event.parent, new Set(removed).add(event.item));
    }
    case "context_item_restored": {
      const removed = editsIn(record, event.parent).removed;
      if (!removed.has(event.item)) return record;
      const rest = new Set(removed);
      rest.delete(event.item);
      return withRemoved(record, event.parent, rest);
    }
    case "context_selected":
      // A choice names the call it was made for. One that names none cannot be looked up later.
      return event.parent === undefined
        ? record
        : { ...record, sentByCall: new Map(record.sentByCall).set(event.parent, event.sent) };
    default:
      return record;
  }
}

function withRemoved(
  record: EditRecord,
  conversation: EventId | undefined,
  removed: ReadonlySet<EventId>,
): EditRecord {
  return { ...record, removedIn: new Map(record.removedIn).set(conversation, removed) };
}

/**
 * The edits, and how the provider that will be asked treats reasoning that is
 * sent back. With `asked`, reasoning that another provider or model wrote is
 * left out as `other_model`, whatever the rule (ADR-0022, item 15).
 */
export type ContextView = ContextEdits & {
  readonly reasoning: ReasoningPolicy;
  readonly asked?: Answerer;
};

export function selectContext(history: History, view: ContextView): Selection {
  const messages: ModelMessage[] = [];
  const sent: EventId[] = [];
  const omitted: Omission[] = [];
  const isThinking = new Set(
    history.messages.flatMap(({ blocks }) =>
      blocks.flatMap((block) => (block.type === "thinking" ? [block.id] : [])),
    ),
  );
  // What goes out so far, reasoning apart from the rest.
  const now = { plain: [] as EventId[], thinking: [] as EventId[] };
  // A call and its result go together or not at all: the calls that have a result to go with
  // them, and the calls that went, which a result follows.
  const pairs = {
    answered: new Set(
      history.messages.flatMap(({ blocks }) =>
        blocks.flatMap((block) =>
          block.type === "tool_result" && !view.removed.has(block.id) ? [block.answers] : [],
        ),
      ),
    ),
    sent: new Set<EventId>(),
  };

  for (const message of history.messages) {
    if (message.role === "assistant" && message.outcome.status !== "completed") {
      omitted.push({ id: message.id, reason: message.outcome.status });
      continue;
    }
    // What the provider had before it when it wrote this message, if the log says.
    const written =
      message.role === "assistant" && message.call !== undefined
        ? view.sentByCall.get(message.call)
        : undefined;
    const then =
      written === undefined
        ? undefined
        : {
            plain: written.filter((id) => !isThinking.has(id)),
            thinking: written.filter((id) => isThinking.has(id)),
          };

    // Who wrote this message, when it is a reply and the log says.
    const author =
      message.role === "assistant" && message.call !== undefined
        ? history.writtenBy.get(message.call)
        : undefined;
    const blocks: ModelBlock[] = [];
    for (const block of message.blocks) {
      const reason = view.removed.has(block.id)
        ? "removed"
        : whyNot(block, view, then, now, author, pairs);
      const out = reason === undefined ? toModelBlock(block) : undefined;
      if (out !== undefined) {
        blocks.push(out);
        if (block.type === "tool_call") pairs.sent.add(block.id);
        sent.push(block.id);
        (block.type === "thinking" ? now.thinking : now.plain).push(block.id);
      } else {
        omitted.push({ id: block.id, reason: reason ?? "unmodelled" });
      }
      // The provider wrote a reply's later blocks with its earlier ones before it.
      (block.type === "thinking" ? then?.thinking : then?.plain)?.push(block.id);
    }
    if (blocks.length > 0) messages.push({ role: message.role, blocks });
    // A prompt and its one block share an id, which then already has its reason.
    else if (!omitted.some(({ id }) => id === message.id)) {
      omitted.push({ id: message.id, reason: "empty" });
    }
  }
  return { messages, sent, omitted };
}

/** A block as a request holds it, rebuilt field by field: it carries no id. */
function toModelBlock(block: HistoryBlock): ModelBlock | undefined {
  switch (block.type) {
    case "text":
      return { type: "text", text: block.text };
    case "thinking": {
      const { text, providerMetadata } = block;
      return { type: "thinking", text, providerMetadata };
    }
    case "tool_call": {
      const { callId, name, input, providerMetadata } = block;
      return { type: "tool_call", callId, name, input, providerMetadata };
    }
    case "tool_result": {
      const { callId, text, failed } = block;
      return { type: "tool_result", callId, text, failed };
    }
    case "unrecognized":
      return undefined;
  }
}

/** Why a block cannot be sent, or `undefined` when it can. */
function whyNot(
  block: HistoryBlock,
  view: ContextView,
  then: { plain: EventId[]; thinking: EventId[] } | undefined,
  now: { plain: EventId[]; thinking: EventId[] },
  author: Answerer | undefined,
  pairs: { readonly answered: ReadonlySet<EventId>; readonly sent: ReadonlySet<EventId> },
): OmissionReason | undefined {
  if (block.type === "unrecognized") return "unmodelled";
  if (block.type === "tool_call") return pairs.answered.has(block.id) ? undefined : "unanswered";
  if (block.type === "tool_result") return pairs.sent.has(block.answers) ? undefined : "unasked";
  if (block.type !== "thinking") return undefined;
  // Reasoning goes back only to the provider and the model that wrote it.
  const { asked } = view;
  if (asked !== undefined && author !== undefined && !sameAnswerer(asked, author)) {
    return "other_model";
  }
  // The core does not look inside provider data. It can only see that there is none.
  return judgeReasoning(view.reasoning, {
    hasProviderData: block.providerMetadata !== undefined,
    whenWritten: then,
    now,
    anythingRemoved: view.removed.size > 0,
  });
}

function sameAnswerer(one: Answerer, other: Answerer): boolean {
  return one.provider === other.provider && one.model === other.model;
}
