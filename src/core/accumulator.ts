/**
 * Assembles a reply from its stream events, as a fold:
 *
 *   completeReply(events.reduce(applyStreamEvent, EMPTY_DRAFT))
 *
 * `applyStreamEvent` is pure and never changes the draft it is given, so the
 * draft after any prefix of the stream is a value in its own right: what has
 * arrived so far.
 */

import { StreamProtocolError } from "./errors.ts";
import type { AssistantBlock, AssistantReply, ParsedInput, StopKind } from "./reply.ts";
import type { StreamEvent } from "./stream-event.ts";
import { hourOf, mergeUsage, type UsageUpdate } from "./usage.ts";

/** A reply in the making. Fields are `undefined` until the event that carries them arrives. */
export type ReplyDraft = {
  readonly id: string | undefined;
  readonly model: string | undefined;
  /** Every block started so far, by index. */
  readonly blocks: ReadonlyMap<number, AssistantBlock>;
  /** The indexes of blocks that have started and not yet stopped. */
  readonly openBlocks: ReadonlySet<number>;
  readonly usage: UsageUpdate;
  readonly stop: StopKind | undefined;
  readonly stopReason: string | undefined;
  /** Whether `message_end` has arrived. Nothing may follow it. */
  readonly ended: boolean;
};

export const EMPTY_DRAFT: ReplyDraft = {
  id: undefined,
  model: undefined,
  blocks: new Map(),
  openBlocks: new Set(),
  usage: {},
  stop: undefined,
  stopReason: undefined,
  ended: false,
};

/** @throws {StreamProtocolError} if the event cannot follow what the draft already holds. */
export function applyStreamEvent(draft: ReplyDraft, event: StreamEvent): ReplyDraft {
  if (event.type === "unrecognized") return draft;

  if (event.type === "message_start") {
    if (draft.id !== undefined) throw new StreamProtocolError("message_start arrived twice");
    const usage = mergeUsage(draft.usage, event.usage);
    return { ...draft, id: event.id, model: event.model, usage };
  }
  if (draft.id === undefined) {
    throw new StreamProtocolError(`${event.type} arrived before message_start`);
  }
  if (draft.ended) {
    throw new StreamProtocolError(`${event.type} arrived after message_end`);
  }

  switch (event.type) {
    case "block_start": {
      if (draft.blocks.has(event.index)) {
        throw new StreamProtocolError(`block ${event.index} was started twice`);
      }
      const openBlocks = new Set(draft.openBlocks).add(event.index);
      return { ...withBlock(draft, event.index, event.block), openBlocks };
    }
    case "text_delta": {
      const block = openBlock(draft, event);
      if (block.type !== "text") throw wrongBlockType(event, block);
      return withBlock(draft, event.index, { ...block, text: block.text + event.text });
    }
    case "thinking_delta": {
      const block = openBlock(draft, event);
      if (block.type !== "thinking") throw wrongBlockType(event, block);
      return withBlock(draft, event.index, { ...block, text: block.text + event.text });
    }
    case "tool_input_delta": {
      const block = openBlock(draft, event);
      if (block.type !== "tool_call") throw wrongBlockType(event, block);
      return withBlock(draft, event.index, { ...block, input: block.input + event.text });
    }
    case "block_metadata": {
      const block = openBlock(draft, event);
      if (block.type !== "thinking") throw wrongBlockType(event, block);
      if (block.providerMetadata !== undefined) {
        throw new StreamProtocolError(`block ${event.index} received provider metadata twice`);
      }
      return withBlock(draft, event.index, { ...block, providerMetadata: event.providerMetadata });
    }
    case "block_stop": {
      const block = openBlock(draft, event);
      const openBlocks = new Set(draft.openBlocks);
      openBlocks.delete(event.index);
      // A call's input is whole now, and is read once (ADR-0023, item 8).
      const ended =
        block.type === "tool_call"
          ? withBlock(draft, event.index, { ...block, parsed: parseInput(block.input) })
          : draft;
      return { ...ended, openBlocks };
    }
    case "message_delta": {
      const usage = mergeUsage(draft.usage, event.usage);
      return {
        ...draft,
        stop: event.stop ?? draft.stop,
        stopReason: event.stopReason ?? draft.stopReason,
        usage,
      };
    }
    case "message_end": {
      const [stillOpen] = draft.openBlocks;
      if (stillOpen !== undefined) {
        throw new StreamProtocolError(`message_end arrived while block ${stillOpen} was open`);
      }
      return { ...draft, ended: true };
    }
  }
}

/**
 * Turns a draft that has seen `message_end` into the finished reply, with its
 * blocks in index order.
 *
 * @throws {StreamProtocolError} if the reply never ended, or ended without a
 *   stop reason. Token counts the provider did not report stay unreported.
 */
export function completeReply(draft: ReplyDraft): AssistantReply {
  const { id, model, stop, stopReason, usage } = draft;
  if (id === undefined || model === undefined || !draft.ended) {
    throw new StreamProtocolError("the stream stopped before message_end");
  }
  if (stop === undefined || stopReason === undefined) {
    throw new StreamProtocolError("the reply ended without a stop reason");
  }
  // A reply that arrived whole is not lost for want of its counts; they stay "not reported".
  const { inputTokens, outputTokens } = usage;
  const blocks = [...draft.blocks].sort(([a], [b]) => a - b).map(([, block]) => block);

  return {
    id,
    model,
    blocks,
    stop,
    stopReason,
    usage: {
      inputTokens,
      outputTokens,
      thinkingTokens: usage.thinkingTokens,
      cacheReadTokens: usage.cacheReadTokens,
      cacheWriteTokens: usage.cacheWriteTokens,
      ...hourOf(usage.cacheWrite1hTokens),
    },
  };
}

/**
 * What a call's input holds. A call that sent no text at all asks for a tool
 * that takes no input, and is read as an empty object. Never throws: input
 * that is not JSON is the model's mistake, and stays on the block.
 */
export function parseInput(text: string): ParsedInput {
  if (text.trim() === "") return { ok: true, value: {} };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, problem: "The input is not JSON." };
  }
}

type BlockEvent = { readonly type: string; readonly index: number };

/** The block an event is addressed to, which must have started and not yet stopped. */
function openBlock(draft: ReplyDraft, event: BlockEvent): AssistantBlock {
  const block = draft.blocks.get(event.index);
  if (block === undefined || !draft.openBlocks.has(event.index)) {
    throw new StreamProtocolError(
      `${event.type} is addressed to block ${event.index}, which is not open`,
    );
  }
  return block;
}

function withBlock(draft: ReplyDraft, index: number, block: AssistantBlock): ReplyDraft {
  return { ...draft, blocks: new Map(draft.blocks).set(index, block) };
}

function wrongBlockType(event: BlockEvent, block: AssistantBlock): StreamProtocolError {
  return new StreamProtocolError(
    `${event.type} is addressed to block ${event.index}, which is a ${block.type} block`,
  );
}
