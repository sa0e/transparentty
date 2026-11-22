import { describe, expect, test } from "bun:test";
import { recording } from "../../../test/fixtures/wire.ts";
import { applyStreamEvent, completeReply, EMPTY_DRAFT } from "../../core/accumulator.ts";
import { ApiError } from "../../core/errors.ts";
import { createSseParser, type SseRecord } from "../../core/sse.ts";
import { MalformedEventError, stopKindOf, toStreamEvents, usageOf } from "./stream.ts";

const recorded = (): SseRecord[] =>
  createSseParser().push(recording("gemini/interactions-tool-call.sse"));

const replyOf = (records: readonly SseRecord[]) =>
  completeReply(records.flatMap(toStreamEvents).reduce(applyStreamEvent, EMPTY_DRAFT));

/** A record as Google writes it: the event's name on its `event:` line and in its data. */
const record = (event_type: string, fields: object = {}): SseRecord => ({
  event: event_type,
  data: JSON.stringify({ ...fields, event_type }),
});

/** What a call threw; the test fails if it threw nothing. */
const thrown = (call: () => unknown): unknown => {
  try {
    call();
  } catch (error) {
    return error;
  }
  throw new Error("nothing was thrown");
};

describe("the recorded stream", () => {
  test("puts the probe's I1 together: a signed thought, then a call, stopping for the tool", () => {
    const reply = replyOf(recorded());

    expect(reply).toEqual({
      id: "",
      model: "gemini-3.8-flash",
      blocks: [
        { type: "thinking", text: "", providerMetadata: { signature: "<504 characters>" } },
        {
          type: "tool_call",
          callId: "<redacted>",
          name: "get_time",
          input: '{"city":"Oslo","days_ahead":0}',
          parsed: { ok: true, value: { city: "Oslo", days_ahead: 0 } },
        },
      ],
      stop: "tool",
      stopReason: "requires_action",
      usage: {
        inputTokens: 96,
        outputTokens: 78,
        thinkingTokens: 55,
        cacheReadTokens: 0,
        cacheWriteTokens: undefined,
      },
    });
  });

  test("gives nothing for the status update and the closing [DONE]", () => {
    const events = recorded().map((each) => [each.event, toStreamEvents(each).length]);

    expect(events).toContainEqual(["interaction.status_update", 0]);
    expect(events.at(-1)).toEqual(["done", 0]);
  });
});

describe("toStreamEvents", () => {
  test("adds a thought's summary and a reply's text, piece by piece, and ends at completed", () => {
    const reply = replyOf([
      record("interaction.created", { interaction: { model: "m" } }),
      record("step.start", { index: 0, step: { type: "thought" } }),
      record("step.delta", {
        index: 0,
        delta: { type: "thought_summary", content: { type: "text", text: "Look " } },
      }),
      record("step.delta", {
        index: 0,
        delta: { type: "thought_summary", content: { type: "text", text: "it up." } },
      }),
      record("step.delta", { index: 0, delta: { type: "thought_signature", signature: "sig" } }),
      record("step.stop", { index: 0 }),
      record("step.start", { index: 1, step: { type: "model_output" } }),
      record("step.delta", { index: 1, delta: { type: "text", text: "It is " } }),
      record("step.delta", { index: 1, delta: { type: "text", text: "14:05." } }),
      record("step.stop", { index: 1 }),
      record("interaction.completed", { interaction: { status: "completed" } }),
    ]);

    expect(reply.blocks).toEqual([
      { type: "thinking", text: "Look it up.", providerMetadata: { signature: "sig" } },
      { type: "text", text: "It is 14:05." },
    ]);
    expect(reply).toMatchObject({ stop: "end", stopReason: "completed" });
  });

  test("passes on whole an event, a step or a delta it does not know", () => {
    const search = { type: "google_search_call", query: "Oslo" };

    expect(toStreamEvents(record("interaction.paused", { why: 1 }))).toEqual([
      {
        type: "unrecognized",
        providerType: "interaction.paused",
        raw: { why: 1, event_type: "interaction.paused" },
      },
    ]);
    expect(toStreamEvents(record("step.start", { index: 2, step: search }))).toEqual([
      {
        type: "block_start",
        index: 2,
        block: { type: "unrecognized", providerType: "google_search_call", raw: search },
      },
    ]);
    expect(toStreamEvents(record("step.delta", { index: 2, delta: { type: "audio" } }))).toEqual([
      expect.objectContaining({ type: "unrecognized", providerType: "audio" }),
    ]);
  });

  test("takes the record's own name when its data has none", () => {
    const unnamed = { event: "step.stop", data: '{"index":3}' };

    expect(toStreamEvents(unnamed)).toEqual([{ type: "block_stop", index: 3 }]);
  });

  test("turns Google's error in the stream into an API error, not tried again", () => {
    const error = thrown(() =>
      toStreamEvents(record("error", { error: { message: "Busy.", code: "unavailable" } })),
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: undefined,
      message: "Interactions API error during the stream: Busy.",
      errorType: "unavailable",
      retryable: false,
      window: false,
    });
  });

  test("refuses a record that is not a JSON object, a step without an index, a call without its id", () => {
    const records: SseRecord[] = [
      { event: "step.delta", data: "not json" },
      { event: "step.delta", data: "[1]" },
      record("step.stop"),
      record("step.start", { index: 0, step: { type: "function_call", name: "get_time" } }),
    ];

    for (const each of records) {
      expect(thrown(() => toStreamEvents(each))).toBeInstanceOf(MalformedEventError);
    }
  });
});

describe("stopKindOf and usageOf", () => {
  test("names each status in core's words, keeping anything else as other", () => {
    const statuses = ["completed", "requires_action", "incomplete", "failed", "cancelled"];

    expect(statuses.map(stopKindOf)).toEqual(["end", "tool", "length", "other", "other"]);
  });

  test("takes the cached tokens out of the input, and adds the thoughts to the output", () => {
    expect(
      usageOf({
        total_input_tokens: 1000,
        total_cached_tokens: 600,
        total_output_tokens: 40,
        total_thought_tokens: 200,
      }),
    ).toEqual({ inputTokens: 400, outputTokens: 240, thinkingTokens: 200, cacheReadTokens: 600 });
    expect(usageOf({})).toEqual({});
  });
});
