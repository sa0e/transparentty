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
 *
 * What the user edited is in the log the same way (ADR-0024). An edit is a
 * new version of an item, named by the id of its event, and the newest
 * version is sent in the item's place. The rule for reasoning compares ids,
 * so it is given the version's id where the item stands: reasoning written
 * after the item then no longer fits, and reasoning written before it does.
 */

import type { AgentEvent, Answerer, EditedItem, EventId } from "./agent-event.ts";
import type { History, HistoryBlock } from "./history.ts";
import type { ModelBlock, ModelMessage } from "./provider.ts";
import { judgeReasoning, type ReasoningPolicy } from "./reasoning.ts";
import { type Relief, reliefSpan, type Summary, turnsSpan } from "./summary.ts";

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
 * - `tools_changed`: reasoning written when other tools were offered, under a
 *   provider whose data with it covers the tools (ADR-0027, decision 12).
 * - `system_changed`: reasoning written under another system prompt, under a
 *   provider whose data with it covers the system prompt (ADR-0030, decision 11).
 * - `summarized`: what a summary is sent in place of: an accepted summary of
 *   old turns (ADR-0032) or the relief in force (ADR-0044).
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
  | "tools_changed"
  | "system_changed"
  | "summarized"
  | "empty";

/** One thing left out. `id` names a block, or a whole message when all of it was left out. */
export type Omission = { readonly id: EventId; readonly reason: OmissionReason };

export type Selection = {
  /** What to send, oldest first. */
  readonly messages: readonly ModelMessage[];
  /** The ids of the blocks in `messages`, in the order they are sent: the items, edited or not. */
  readonly sent: readonly EventId[];
  /** The items of `sent` that went out as an edited version, and which. */
  readonly edited: readonly EditedItem[];
  /** In the order the history has them. */
  readonly omitted: readonly Omission[];
};

/** An edited version of an item: the id of the edit that made it, and its text. */
export type Version = { readonly id: EventId; readonly text: string };

/**
 * What the log holds, beside the history, that decides what one
 * conversation's next request holds: the items the user removed in it, and
 * what each model call sent, by the id of the call. `edited` and
 * `versionsByCall` say the same of edits; absent, nothing was edited.
 */
export type ContextEdits = {
  readonly removed: ReadonlySet<EventId>;
  readonly sentByCall: ReadonlyMap<EventId, readonly EventId[]>;
  /** The items edited in this conversation, by item: the version in force. */
  readonly edited?: ReadonlyMap<EventId, Version>;
  /** For each model call, the items it sent as an edited version: by item, the version's id. */
  readonly versionsByCall?: ReadonlyMap<EventId, ReadonlyMap<EventId, EventId>>;
};

export const NO_EDITS: ContextEdits = {
  removed: new Set(),
  sentByCall: new Map(),
  edited: new Map(),
  versionsByCall: new Map(),
};

/**
 * The same for every conversation: what was removed, and what was edited, by
 * the conversation it was done in. `undefined` holds what names no conversation.
 */
export type EditRecord = {
  readonly removedIn: ReadonlyMap<EventId | undefined, ReadonlySet<EventId>>;
  readonly sentByCall: ReadonlyMap<EventId, readonly EventId[]>;
  /** Every version an edit made, by the edit's id: the item it is of, and its text. */
  readonly versions: ReadonlyMap<EventId, { readonly item: EventId; readonly text: string }>;
  /** For each item edited in a conversation, the id of the version in force there. */
  readonly editedIn: ReadonlyMap<EventId | undefined, ReadonlyMap<EventId, EventId>>;
  readonly versionsByCall: ReadonlyMap<EventId, ReadonlyMap<EventId, EventId>>;
};

export const EMPTY_EDIT_RECORD: EditRecord = {
  removedIn: new Map(),
  sentByCall: new Map(),
  versions: new Map(),
  editedIn: new Map(),
  versionsByCall: new Map(),
};

/** What decides the next request of one conversation. */
export function editsIn(record: EditRecord, conversation: EventId | undefined): ContextEdits {
  const edited = new Map<EventId, Version>();
  for (const [item, id] of record.editedIn.get(conversation) ?? []) {
    const version = record.versions.get(id);
    if (version !== undefined) edited.set(item, { id, text: version.text });
  }
  return {
    removed: record.removedIn.get(conversation) ?? NO_EDITS.removed,
    sentByCall: record.sentByCall,
    edited,
    versionsByCall: record.versionsByCall,
  };
}

/** Whether a block's text can be edited: a prompt's or a reply's text, or a tool result. */
export function isEditable(block: HistoryBlock): boolean {
  return block.type === "text" || block.type === "tool_result";
}

/**
 * The text an item is sent with now: its version in force, or what was said.
 * `undefined` when the history holds no such item, or it cannot be edited.
 */
export function textInForce(
  history: History,
  edits: ContextEdits,
  item: EventId,
): string | undefined {
  const block = history.messages.flatMap(({ blocks }) => blocks).find(({ id }) => id === item);
  if (block === undefined || (block.type !== "text" && block.type !== "tool_result")) {
    return undefined;
  }
  return edits.edited?.get(item)?.text ?? block.text;
}

/** The record after one more event. An event that says nothing new returns the record it was given. */
export function applyEditEvent(record: EditRecord, event: AgentEvent): EditRecord {
  switch (event.kind) {
    case "conversation_started": {
      // A split begins with what its origin had thrown away of the line it takes over, and had edited.
      const { id, removed = [], edited = [] } = event;
      const thrown =
        removed.length === 0
          ? record
          : { ...record, removedIn: new Map(record.removedIn).set(id, new Set(removed)) };
      const inForce = new Map(
        edited.flatMap((version) => {
          const of = record.versions.get(version)?.item;
          return of === undefined ? [] : [[of, version] as const];
        }),
      );
      return inForce.size === 0
        ? thrown
        : { ...thrown, editedIn: new Map(thrown.editedIn).set(id, inForce) };
    }
    case "context_item_edited": {
      const { id, item, text, parent } = event;
      const inForce = new Map(record.editedIn.get(parent)).set(item, id);
      return {
        ...record,
        versions: new Map(record.versions).set(id, { item, text }),
        editedIn: new Map(record.editedIn).set(parent, inForce),
      };
    }
    case "context_item_reverted": {
      const inForce = record.editedIn.get(event.parent);
      if (inForce?.has(event.item) !== true) return record;
      const rest = new Map(inForce);
      rest.delete(event.item);
      return { ...record, editedIn: new Map(record.editedIn).set(event.parent, rest) };
    }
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
    case "context_selected": {
      // A choice names the call it was made for. One that names none cannot be looked up later.
      const { parent, sent, edited = [] } = event;
      if (parent === undefined) return record;
      const sentByCall = new Map(record.sentByCall).set(parent, sent);
      if (edited.length === 0) return { ...record, sentByCall };
      const versions = new Map(edited.map(({ item, version }) => [item, version]));
      return {
        ...record,
        sentByCall,
        versionsByCall: new Map(record.versionsByCall).set(parent, versions),
      };
    }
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
  /**
   * The system prompt the request goes with, as `systemKey` gives it.
   * Reasoning written under another is left out as `system_changed`; absent,
   * nothing is compared.
   */
  readonly system?: string;
  /**
   * The tools the request offers, as `toolsKey` gives them; reasoning written
   * when others were offered is left out as `tools_changed`. Absent, the
   * history's whole list.
   */
  readonly tools?: string;
  /** The summaries in force, each sent in place of the turns it stands for (ADR-0032). */
  readonly summaries?: readonly Summary[];
  /** The relief in force, sent after the turn's prompt in place of what it stands for (ADR-0044). */
  readonly relief?: Relief;
};

export function selectContext(history: History, view: ContextView): Selection {
  const messages: ModelMessage[] = [];
  const sent: EventId[] = [];
  const asVersions: EditedItem[] = [];
  const omitted: Omission[] = [];
  const edited: ReadonlyMap<EventId, Version> = view.edited ?? new Map();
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

  // Where each summary's turns stand, and the summary that waits to go out before the next prompt.
  const spans = (view.summaries ?? []).flatMap((summary) => {
    const span = turnsSpan(history.messages, summary.from, summary.to);
    return span === undefined ? [] : [{ summary, ...span }];
  });
  let waiting: Summary | undefined;
  const summaryBlock = (summary: Summary): ModelBlock => {
    sent.push(summary.id);
    now.plain.push(summary.id);
    return { type: "text", text: summary.text };
  };
  // Where the relief's messages stand, and the message its summary goes after (ADR-0044).
  const { relief } = view;
  const relieved = relief === undefined ? undefined : reliefSpan(history.messages, relief);
  const reliefBlock = (): ModelBlock[] => {
    if (relief === undefined) return [];
    // The version's id, so reasoning written after an earlier text no longer fits.
    sent.push(relief.version);
    now.plain.push(relief.version);
    return [{ type: "text", text: relief.text }];
  };
  for (const [index, message] of history.messages.entries()) {
    if (
      relieved !== undefined &&
      index >= relieved.start &&
      index < relieved.end &&
      index !== relieved.anchor
    ) {
      for (const block of message.blocks) omitted.push({ id: block.id, reason: "summarized" });
      if (index === relieved.end - 1 && relieved.anchor === undefined) {
        messages.push({ role: "user", blocks: reliefBlock() });
      }
      continue;
    }
    const span = spans.find(({ start, end }) => index >= start && index < end);
    if (span !== undefined) {
      for (const block of message.blocks) omitted.push({ id: block.id, reason: "summarized" });
      if (index === span.end - 1) waiting = span.summary;
      continue;
    }
    // A summary goes out as the first block of the prompt that follows its turns.
    const leading = [
      // A relief made at a turn's start goes ahead of the prompt it was made for (ADR-0044).
      ...(relieved?.ahead === true && index === relieved.anchor ? reliefBlock() : []),
      ...(waiting === undefined ? [] : [summaryBlock(waiting)]),
    ];
    waiting = undefined;
    if (message.role === "assistant" && message.outcome.status !== "completed") {
      omitted.push({ id: message.id, reason: message.outcome.status });
      continue;
    }
    // What the provider had before it when it wrote this message, if the log says.
    const written =
      message.role === "assistant" && message.call !== undefined
        ? view.sentByCall.get(message.call)
        : undefined;
    // An item that call sent as an edited version stood there as that version.
    const wasSentAs =
      message.role === "assistant" && message.call !== undefined
        ? view.versionsByCall?.get(message.call)
        : undefined;
    const then =
      written === undefined
        ? undefined
        : {
            plain: written
              .filter((id) => !isThinking.has(id))
              .map((id) => wasSentAs?.get(id) ?? id),
            thinking: written.filter((id) => isThinking.has(id)),
          };

    // Who wrote this message, when it is a reply and the log says.
    const author =
      message.role === "assistant" && message.call !== undefined
        ? history.writtenBy.get(message.call)
        : undefined;
    const blocks: ModelBlock[] = [...leading];
    for (const block of message.blocks) {
      // The tools offered when it was written, against those offered now; a log that does not say is taken as unchanged.
      const writtenWith =
        message.role === "assistant" && message.call !== undefined
          ? history.toolsAt.get(message.call)
          : undefined;
      const toolsChanged =
        writtenWith !== undefined && writtenWith !== (view.tools ?? history.tools);
      const underSystem =
        message.role === "assistant" && message.call !== undefined
          ? history.systemAt.get(message.call)
          : undefined;
      const systemChanged =
        view.system !== undefined && underSystem !== undefined && underSystem !== view.system;
      const reason = view.removed.has(block.id)
        ? "removed"
        : whyNot(block, view, then, now, author, pairs, { toolsChanged, systemChanged });
      const version = isEditable(block) ? edited.get(block.id) : undefined;
      const out = reason === undefined ? toModelBlock(block, version?.text) : undefined;
      if (out !== undefined) {
        blocks.push(out);
        if (block.type === "tool_call") pairs.sent.add(block.id);
        sent.push(block.id);
        if (version !== undefined) asVersions.push({ item: block.id, version: version.id });
        // The rule for reasoning sees the version where the item stands.
        (block.type === "thinking" ? now.thinking : now.plain).push(version?.id ?? block.id);
      } else {
        omitted.push({ id: block.id, reason: reason ?? "unmodelled" });
      }
      // The provider wrote a reply's later blocks with its earlier ones before it.
      (block.type === "thinking" ? then?.thinking : then?.plain)?.push(block.id);
    }
    // The relief's summary follows what is kept of the message it goes after.
    if (relieved !== undefined && relieved.ahead !== true && index === relieved.anchor) {
      blocks.push(...reliefBlock());
    }
    if (blocks.length > 0) messages.push({ role: message.role, blocks });
    // A prompt and its one block share an id, which then already has its reason.
    else if (!omitted.some(({ id }) => id === message.id)) {
      omitted.push({ id: message.id, reason: "empty" });
    }
  }
  // A summary of the last turns, with no prompt after them yet, goes out alone.
  if (waiting !== undefined) messages.push({ role: "user", blocks: [summaryBlock(waiting)] });
  return { messages, sent, edited: asVersions, omitted };
}

/**
 * A block as a request holds it, rebuilt field by field: it carries no id.
 * `text`, when given, is an edited version's, sent in place of a text's or a result's.
 */
function toModelBlock(block: HistoryBlock, text?: string): ModelBlock | undefined {
  switch (block.type) {
    case "text":
      return { type: "text", text: text ?? block.text };
    case "thinking": {
      const { text, providerMetadata } = block;
      return { type: "thinking", text, providerMetadata };
    }
    case "tool_call": {
      const { callId, name, input, providerMetadata } = block;
      return { type: "tool_call", callId, name, input, providerMetadata };
    }
    case "tool_result": {
      const { callId, failed } = block;
      return { type: "tool_result", callId, text: text ?? block.text, failed };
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
  changed: { readonly toolsChanged: boolean; readonly systemChanged: boolean },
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
    anythingChanged:
      view.removed.size > 0 || (view.edited?.size ?? 0) > 0 || (view.summaries?.length ?? 0) > 0,
    ...changed,
  });
}

function sameAnswerer(one: Answerer, other: Answerer): boolean {
  return one.provider === other.provider && one.model === other.model;
}
