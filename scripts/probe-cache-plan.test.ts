import { describe, expect, test } from "bun:test";
import { toMessagesRequest } from "../src/providers/anthropic/wire.ts";
import {
  type CacheOutcome,
  checksOf,
  readCache,
  totalOf,
  withMarkers,
} from "./probe-cache-plan.ts";

const request = toMessagesRequest(
  {
    model: "m",
    maxTokens: 64,
    system: ["You are a coding agent.", "Run the tests."],
    tools: [{ name: "clock", description: "The time", inputSchema: { type: "object" } }],
    messages: [{ role: "user", blocks: [{ type: "text", text: "Say hello." }] }],
  },
  { thinking: "summarized" },
);

describe("withMarkers", () => {
  test("marks the system prompt's last block and the last message's last block, and nothing else", () => {
    const marked = withMarkers(request, "5m") as {
      system: Array<{ cache_control?: unknown }>;
      messages: Array<{ content: Array<{ type: string; text: string; cache_control?: unknown }> }>;
      tools: Array<{ cache_control?: unknown }>;
      stream: boolean;
    };
    expect(marked.system.map((block) => block.cache_control)).toEqual([
      undefined,
      { type: "ephemeral" },
    ]);
    expect(marked.messages[0]?.content).toEqual([
      { type: "text", text: "Say hello.", cache_control: { type: "ephemeral" } },
    ]);
    expect(marked.tools[0]?.cache_control).toBeUndefined();
    expect(marked.stream).toBe(true);
    // The request it was given is left as it was.
    expect(request.messages[0]?.content).toBe("Say hello.");
  });

  test("asks for an hour on both markers when an hour is the lifetime", () => {
    const marked = withMarkers(request, "1h") as { system: Array<{ cache_control?: unknown }> };
    expect(marked.system[1]?.cache_control).toEqual({ type: "ephemeral", ttl: "1h" });
  });
});

const stream = (start: object, end: object) =>
  [
    `event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { usage: start } })}\n\n`,
    `event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: end })}\n\n`,
  ].join("");

describe("readCache", () => {
  test("reads the counts at the stream's start and end, the writes by lifetime where given", () => {
    const body = stream(
      {
        input_tokens: 4,
        cache_creation_input_tokens: 2400,
        cache_read_input_tokens: 0,
        output_tokens: 1,
      },
      {
        input_tokens: 4,
        cache_creation_input_tokens: 2400,
        cache_read_input_tokens: 0,
        output_tokens: 12,
        cache_creation: { ephemeral_5m_input_tokens: 2400, ephemeral_1h_input_tokens: 0 },
      },
    );
    const outcome = readCache(200, body);
    expect(outcome).toEqual({
      status: 200,
      start: { input: 4, read: 0, written: 2400, output: 1 },
      end: { input: 4, read: 0, written: 2400, written5m: 2400, written1h: 0, output: 12 },
      stopReason: "end_turn",
    });
    expect(totalOf(outcome.end ?? {})).toBe(2404);
  });

  test("reads a refusal's message", () => {
    expect(readCache(400, '{"type":"error","error":{"message":"Too many markers"}}')).toEqual({
      status: 400,
      error: "Too many markers",
    });
  });
});

describe("checksOf", () => {
  const answered = (counts: object): CacheOutcome => ({ status: 200, end: counts });
  test("sets each probe against what the documentation leads us to expect", () => {
    const outcomes = {
      first: answered({ input: 4, read: 0, written: 2400, written5m: 2400 }),
      again: answered({ input: 4, read: 2400, written: 0 }),
      grown: answered({ input: 4, read: 2400, written: 120 }),
      split: answered({ input: 4, read: 2300, written: 20 }),
      edited: answered({ input: 4, read: 2300, written: 130 }),
      hour: answered({ input: 4, read: 0, written: 2410, written1h: 2410 }),
      "hour again": answered({ input: 4, read: 2410, written: 0 }),
    };
    expect(checksOf(outcomes).every(({ held }) => held)).toBe(true);
    expect(checksOf(outcomes)).toHaveLength(9);

    const missed = checksOf({ ...outcomes, again: answered({ input: 2404, read: 0, written: 0 }) });
    expect(missed.filter(({ held }) => !held).map(({ probe }) => probe)).toEqual(["again"]);
    // A probe that was refused or not sent has no checks.
    expect(checksOf({ first: { status: 400, error: "no" } })).toEqual([]);
  });
});
