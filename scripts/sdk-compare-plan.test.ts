import { describe, expect, test } from "bun:test";
import { ApiError } from "../src/core/errors.ts";
import type { Provider } from "../src/core/provider.ts";
import type { StreamEvent } from "../src/core/stream-event.ts";
import { AnthropicClient } from "../src/providers/anthropic/client.ts";
import { AnthropicProvider } from "../src/providers/anthropic/provider.ts";
import { AnthropicSdkProvider } from "../src/providers/anthropic-sdk/provider.ts";
import type { FetchLike } from "../src/providers/sse-stream.ts";
import { collect, recording } from "../test/fixtures/wire.ts";
import {
  CASES,
  centsOf,
  compareEvents,
  compareHeaders,
  errorFactsOf,
  recorder,
  replayOf,
  requestOf,
  shapeOf,
  writtenOf,
} from "./sdk-compare-plan.ts";

const BASE = { model: "claude-opus-5-5", system: ["You help."], tools: [] };
const SETTINGS = { thinking: "summarized" } as const;
const ours = (fetch: FetchLike): Provider =>
  new AnthropicProvider(new AnthropicClient({ apiKey: "k", fetch }), SETTINGS);
const sdk = (fetch: FetchLike): Provider =>
  new AnthropicSdkProvider({ apiKey: "k", fetch }, SETTINGS);

/** A fetch that answers with a recording in pieces of a given size, as a network might split it. */
function inPieces(text: string, size: number): FetchLike {
  return async () => {
    const pieces = text.match(new RegExp(`[\\s\\S]{1,${size}}`, "g")) ?? [];
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const next = pieces.shift();
        if (next === undefined) controller.close();
        else controller.enqueue(new TextEncoder().encode(next));
      },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  };
}

describe("requestOf", () => {
  test("is a new agent's first prompt: cache markers for 5 minutes, at high effort", () => {
    const request = requestOf("Say hi.", 100, BASE);
    expect(request).toMatchObject({ model: "claude-opus-5-5", maxTokens: 100, cache: "5m" });
    expect(request.effort).toBe("high");
    expect(request.messages).toEqual([
      { role: "user", blocks: [{ type: "text", text: "Say hi." }] },
    ]);
  });

  test("caps only the reasoning case below the program's own limit", () => {
    expect(CASES.map(({ name, maxTokens }) => [name, maxTokens])).toEqual([
      ["text", 16_000],
      ["tool_call", 16_000],
      ["reasoning", 2_000],
    ]);
  });
});

describe("recorder and replayOf", () => {
  test("keep an exchange whole, with when its body began and ended", async () => {
    let clock = 0;
    const { observer, exchanges } = recorder(() => (clock += 10));
    await collect(
      ours(inPieces(recording("anthropic/stream-thinking-summarized.sse"), 97)).stream(
        requestOf("Is 391 prime?", 100, BASE),
        { observer },
      ),
    );
    const [exchange] = exchanges;
    expect(exchanges).toHaveLength(1);
    expect(exchange?.end).toBe("ended");
    expect(exchange?.chunks.join("")).toBe(recording("anthropic/stream-thinking-summarized.sse"));
    expect(exchange?.firstChunkMs).toBeLessThan(exchange?.endMs ?? 0);
  });

  test.each([
    ["ours", "the SDK", ours, sdk],
    ["the SDK", "ours", sdk, ours],
  ] as const)(
    "replay what %s received through %s, and the events match",
    async (_a, _b, first, second) => {
      for (const file of ["stream-thinking-summarized.sse", "stream-tool-calls-two-cities.sse"]) {
        const { observer, exchanges } = recorder(() => 0);
        const request = requestOf("Go.", 100, BASE);
        const live = await collect(
          first(inPieces(recording(`anthropic/${file}`), 61)).stream(request, { observer }),
        );
        const [exchange] = exchanges;
        if (exchange === undefined) throw new Error("nothing recorded");

        const replayed = await collect(second(replayOf(exchange)).stream(request));

        expect(compareEvents(live, replayed)).toEqual({ same: true, events: live.length });
      }
    },
  );
});

describe("compareHeaders", () => {
  test("sorts the names into the same, the differing and each side's own, without regard to case", () => {
    const result = compareHeaders(
      { "X-Api-Key": "[redacted]", "content-type": "application/json", "user-agent": "Bun/1.4.4" },
      {
        authorization: "[redacted]",
        "Content-Type": "application/json",
        "user-agent": "Anthropic/JS 1.5.0",
      },
    );
    expect(result).toEqual({
      same: ["content-type"],
      differ: [{ name: "user-agent", ours: "Bun/1.4.4", sdk: "Anthropic/JS 1.5.0" }],
      onlyOurs: { "x-api-key": "[redacted]" },
      onlySdk: { authorization: "[redacted]" },
    });
  });
});

describe("compareEvents", () => {
  const start: StreamEvent = {
    type: "message_start",
    id: "msg_1",
    model: "m",
    usage: { inputTokens: 1 },
  };

  test("finds two lists the same when only the order of keys differs", () => {
    const reordered = {
      usage: { inputTokens: 1 },
      model: "m",
      id: "msg_1",
      type: "message_start",
    } as const;
    expect(compareEvents([start], [reordered])).toEqual({ same: true, events: 1 });
  });

  test("says where two lists first part, including one that stops early", () => {
    const end: StreamEvent = { type: "message_end" };
    expect(compareEvents([start, end], [start])).toEqual({
      same: false,
      at: 1,
      expected: end,
      got: undefined,
    });
  });
});

describe("shapeOf, errorFactsOf, centsOf and writtenOf", () => {
  test("say what a reply was in brief", async () => {
    const events = await collect(
      ours(inPieces(recording("anthropic/stream-tool-calls-two-cities.sse"), 4096)).stream(
        requestOf("Go.", 100, BASE),
      ),
    );
    const shape = shapeOf(events);
    expect(shape.blocks).toContain("tool_call clock");
    expect(shape.stop).toBe("tool_use");
    expect(shape.usage.outputTokens).toBeGreaterThan(0);
  });

  test("keep what the core sees of an error", () => {
    const error = new ApiError({
      status: 404,
      message: "Anthropic API error 404: no",
      errorType: "not_found_error",
      requestId: "req_1",
      body: "{}",
      retryable: false,
    });
    expect(errorFactsOf(error)).toEqual({
      name: "ApiError",
      status: 404,
      errorType: "not_found_error",
      requestId: "req_1",
      retryable: false,
      message: "Anthropic API error 404: no",
    });
  });

  test("count cents at Opus 5.5's prices", () => {
    expect(centsOf({ inputTokens: 1_000_000 })).toBe(400);
    expect(
      centsOf({ cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000, outputTokens: 1_000_000 }),
    ).toBe(2520);
  });

  test("write signatures as their length and the provider's ids as placeholders", () => {
    const text = writtenOf({
      signature: "c2lnbmF0dXJl",
      id: "msg_01Abc",
      callId: "toolu_01Xyz",
      requestId: "req_9",
    });
    expect(text).not.toContain("c2lnbmF0dXJl");
    expect(text).not.toContain("msg_01Abc");
    expect(text).not.toContain("req_9");
    expect(text).toContain("<signature, 12 characters>");
  });
});
