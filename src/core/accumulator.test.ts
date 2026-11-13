import { describe, expect, test } from "bun:test";
import { applyStreamEvent, completeReply, EMPTY_DRAFT, type ReplyDraft } from "./accumulator.ts";
import { StreamProtocolError } from "./errors.ts";
import type { StreamEvent } from "./stream-event.ts";

const START: StreamEvent = {
  type: "message_start",
  id: "msg_1",
  model: "test-model",
  usage: { inputTokens: 15, outputTokens: 6 },
};
const DELTA: StreamEvent = {
  type: "message_delta",
  stop: "end",
  stopReason: "end_turn",
  usage: { outputTokens: 24, thinkingTokens: 13 },
};
const END: StreamEvent = { type: "message_end" };
const TEXT_BLOCK = { type: "text", text: "" } as const;
const THINKING_BLOCK = { type: "thinking", text: "" } as const;

function fold(events: readonly StreamEvent[]): ReplyDraft {
  return events.reduce(applyStreamEvent, EMPTY_DRAFT);
}

/** Folds events that are expected to be rejected and returns the error's message. */
function violation(events: readonly StreamEvent[]): string {
  try {
    fold(events);
  } catch (error) {
    if (error instanceof StreamProtocolError) return error.message;
    throw error;
  }
  throw new Error("expected a StreamProtocolError");
}

describe("accumulating a reply", () => {
  test("folds the shape of the recorded stream into one reply", () => {
    const reply = completeReply(
      fold([
        START,
        { type: "block_start", index: 0, block: THINKING_BLOCK },
        { type: "thinking_delta", index: 0, text: "I'm ke" },
        { type: "thinking_delta", index: 0, text: "eping it simple." },
        { type: "block_metadata", index: 0, providerMetadata: { signature: "sig" } },
        { type: "block_stop", index: 0 },
        { type: "block_start", index: 1, block: TEXT_BLOCK },
        { type: "text_delta", index: 1, text: "H" },
        { type: "text_delta", index: 1, text: "ello there" },
        { type: "block_stop", index: 1 },
        DELTA,
        END,
      ]),
    );

    expect(reply).toEqual({
      id: "msg_1",
      model: "test-model",
      blocks: [
        {
          type: "thinking",
          text: "I'm keeping it simple.",
          providerMetadata: { signature: "sig" },
        },
        { type: "text", text: "Hello there" },
      ],
      stop: "end",
      stopReason: "end_turn",
      usage: {
        inputTokens: 15,
        outputTokens: 24,
        thinkingTokens: 13,
        cacheReadTokens: undefined,
        cacheWriteTokens: undefined,
      },
    });
  });

  test("keeps the content a block already had when it started", () => {
    const unrecognized = { type: "unrecognized", providerType: "future", raw: { a: 1 } } as const;
    const reply = completeReply(
      fold([
        START,
        { type: "block_start", index: 0, block: { type: "text", text: "Already " } },
        { type: "text_delta", index: 0, text: "here" },
        { type: "block_stop", index: 0 },
        { type: "block_start", index: 1, block: unrecognized },
        { type: "block_stop", index: 1 },
        DELTA,
        END,
      ]),
    );

    expect(reply.blocks).toEqual([{ type: "text", text: "Already here" }, unrecognized]);
  });

  test("orders blocks by index, not by arrival", () => {
    const reply = completeReply(
      fold([
        START,
        { type: "block_start", index: 1, block: { type: "text", text: "second" } },
        { type: "block_start", index: 0, block: { type: "text", text: "first" } },
        { type: "block_stop", index: 0 },
        { type: "block_stop", index: 1 },
        DELTA,
        END,
      ]),
    );

    expect(reply.blocks.map((block) => block.type === "text" && block.text)).toEqual([
      "first",
      "second",
    ]);
  });

  test("a thinking block with no deltas stays empty, as when the provider withholds it", () => {
    const reply = completeReply(
      fold([
        START,
        { type: "block_start", index: 0, block: THINKING_BLOCK },
        { type: "block_stop", index: 0 },
        DELTA,
        END,
      ]),
    );

    expect(reply.blocks).toEqual([{ type: "thinking", text: "" }]);
  });

  test("unrecognized events leave the draft exactly as it was", () => {
    const before = fold([START]);
    const after = applyStreamEvent(before, { type: "unrecognized", providerType: "x", raw: {} });

    expect(after).toBe(before);
    expect(
      applyStreamEvent(EMPTY_DRAFT, { type: "unrecognized", providerType: "x", raw: {} }),
    ).toBe(EMPTY_DRAFT);
  });
});

describe("the draft", () => {
  test("is never changed by applying an event to it", () => {
    const started = fold([START, { type: "block_start", index: 0, block: TEXT_BLOCK }]);
    const later = applyStreamEvent(started, { type: "text_delta", index: 0, text: "Hi" });

    expect(started.blocks.get(0)).toEqual({ type: "text", text: "" });
    expect(later.blocks.get(0)).toEqual({ type: "text", text: "Hi" });
    expect(EMPTY_DRAFT.blocks.size).toBe(0);
    expect(EMPTY_DRAFT.openBlocks.size).toBe(0);
  });

  test("after a prefix of the stream holds what has arrived so far", () => {
    const partial = fold([
      START,
      { type: "block_start", index: 0, block: TEXT_BLOCK },
      { type: "text_delta", index: 0, text: "Half a rep" },
    ]);

    expect(partial.blocks.get(0)).toEqual({ type: "text", text: "Half a rep" });
    expect([...partial.openBlocks]).toEqual([0]);
    expect(partial.stopReason).toBeUndefined();
    expect(partial.usage.inputTokens).toBe(15);
  });
});

describe("protocol violations", () => {
  const openText: StreamEvent[] = [START, { type: "block_start", index: 0, block: TEXT_BLOCK }];
  const openThinking: StreamEvent[] = [
    START,
    { type: "block_start", index: 0, block: THINKING_BLOCK },
  ];

  test("an event before message_start", () => {
    expect(violation([{ type: "block_start", index: 0, block: TEXT_BLOCK }])).toContain(
      "block_start arrived before message_start",
    );
  });

  test("a second message_start", () => {
    expect(violation([START, START])).toContain("message_start arrived twice");
  });

  test("an event after message_end", () => {
    expect(violation([START, END, { type: "block_start", index: 0, block: TEXT_BLOCK }])).toContain(
      "block_start arrived after message_end",
    );
  });

  test("a block started twice", () => {
    expect(
      violation([...openText, { type: "block_start", index: 0, block: TEXT_BLOCK }]),
    ).toContain("block 0 was started twice");
  });

  test("a delta for a block that never started", () => {
    expect(violation([START, { type: "text_delta", index: 3, text: "x" }])).toContain(
      "text_delta is addressed to block 3, which is not open",
    );
  });

  test("a delta or a second stop for a block that already stopped", () => {
    const stopped: StreamEvent[] = [...openText, { type: "block_stop", index: 0 }];

    expect(violation([...stopped, { type: "text_delta", index: 0, text: "x" }])).toContain(
      "which is not open",
    );
    expect(violation([...stopped, { type: "block_stop", index: 0 }])).toContain(
      "block_stop is addressed to block 0, which is not open",
    );
  });

  test("a delta of the wrong kind for its block", () => {
    expect(violation([...openThinking, { type: "text_delta", index: 0, text: "x" }])).toContain(
      "text_delta is addressed to block 0, which is a thinking block",
    );
    expect(violation([...openText, { type: "thinking_delta", index: 0, text: "x" }])).toContain(
      "thinking_delta is addressed to block 0, which is a text block",
    );
  });

  test("provider metadata sent twice, or to a block that cannot carry it", () => {
    const metadata: StreamEvent = { type: "block_metadata", index: 0, providerMetadata: "sig" };

    expect(violation([...openThinking, metadata, metadata])).toContain(
      "block 0 received provider metadata twice",
    );
    expect(violation([...openText, metadata])).toContain("which is a text block");
  });

  test("message_end while a block is still open", () => {
    expect(violation([...openText, END])).toContain("message_end arrived while block 0 was open");
  });
});

describe("message_delta", () => {
  test("may arrive several times, each merged into what is already known", () => {
    const reply = completeReply(
      fold([
        START,
        { type: "message_delta", stop: "end", stopReason: "end_turn", usage: {} },
        { type: "message_delta", usage: { outputTokens: 24 } },
        { type: "message_delta", usage: { outputTokens: 30, thinkingTokens: 13 } },
        END,
      ]),
    );

    expect(reply.stopReason).toBe("end_turn");
    expect(reply.usage).toMatchObject({ inputTokens: 15, outputTokens: 30, thinkingTokens: 13 });
  });

  test("a later stop reason replaces an earlier one", () => {
    const draft = fold([
      START,
      { type: "message_delta", stop: "other", stopReason: "pause_turn", usage: {} },
      { type: "message_delta", stop: "end", stopReason: "end_turn", usage: {} },
    ]);

    expect(draft.stopReason).toBe("end_turn");
  });

  test("does not end the reply", () => {
    const draft = fold([START, DELTA]);

    expect(draft.ended).toBe(false);
    expect(() => completeReply(draft)).toThrow("the stream stopped before message_end");
  });
});

describe("completeReply", () => {
  test("rejects a draft that never reached message_end", () => {
    expect(() => completeReply(EMPTY_DRAFT)).toThrow(StreamProtocolError);
    expect(() => completeReply(fold([START]))).toThrow("the stream stopped before message_end");
  });

  test("rejects a reply that ended without a stop reason", () => {
    expect(() => completeReply(fold([START, END]))).toThrow(
      "the reply ended without a stop reason",
    );
  });

  test("completes a reply whose token counts were never reported, and leaves them unreported", () => {
    const start: StreamEvent = { type: "message_start", id: "msg_1", model: "m", usage: {} };
    const delta: StreamEvent = {
      type: "message_delta",
      stop: "end",
      stopReason: "end_turn",
      usage: {},
    };

    const reply = completeReply(fold([start, delta, END]));

    expect(reply.usage.inputTokens).toBeUndefined();
    expect(reply.usage.outputTokens).toBeUndefined();
    expect(reply.stop).toBe("end");
  });

  test("still rejects a reply that never said why it stopped", () => {
    const start: StreamEvent = { type: "message_start", id: "msg_1", model: "m", usage: {} };
    const delta: StreamEvent = { type: "message_delta", stopReason: "end_turn", usage: {} };

    expect(() => completeReply(fold([start, delta, END]))).toThrow(
      "the reply ended without a stop reason",
    );
  });
});

describe("a tool call", () => {
  const CALL = { type: "tool_call", callId: "toolu_1", name: "clock", input: "" } as const;
  const piece = (text: string): StreamEvent => ({ type: "tool_input_delta", index: 0, text });
  const call = (...pieces: string[]) =>
    fold([
      START,
      { type: "block_start", index: 0, block: CALL },
      ...pieces.map(piece),
      { type: "block_stop", index: 0 },
    ]).blocks.get(0);

  test("puts its input together from pieces split anywhere, and reads it once the block has ended", () => {
    expect(call("", '{"zone"', ': "Euro', 'pe/Oslo"}')).toEqual({
      ...CALL,
      input: '{"zone": "Europe/Oslo"}',
      parsed: { ok: true, value: { zone: "Europe/Oslo" } },
    });
  });

  test("holds no reading while its input is still arriving", () => {
    const draft = fold([START, { type: "block_start", index: 0, block: CALL }, piece('{"zo')]);

    expect(draft.blocks.get(0)).toEqual({ ...CALL, input: '{"zo' });
  });

  test("keeps input that is not JSON, and says so, without throwing", () => {
    expect(call('{"zone": ')).toMatchObject({
      parsed: { ok: false, problem: "The input is not JSON." },
    });
  });

  test("reads a call that sent no input at all as an empty object", () => {
    expect(call()).toMatchObject({ parsed: { ok: true, value: {} } });
  });

  test("refuses a piece of input addressed to a block that is not a call", () => {
    expect(
      violation([START, { type: "block_start", index: 0, block: TEXT_BLOCK }, piece("{")]),
    ).toContain("tool_input_delta is addressed to block 0, which is a text block");
  });
});
