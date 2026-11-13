import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { ModelRequest } from "../../core/provider.ts";
import type { StreamEvent } from "../../core/stream-event.ts";
import { AnthropicClient, type FetchLike } from "./client.ts";
import { AnthropicProvider } from "./provider.ts";
import { UnsendableRequestError } from "./wire.ts";

const RECORDING = readFileSync(
  new URL("../../../test/fixtures/anthropic/stream-thinking-summarized.sse", import.meta.url),
  "utf8",
);

const REQUEST: ModelRequest = {
  model: "claude-opus-5-5",
  maxTokens: 1024,
  messages: [{ role: "user", blocks: [{ type: "text", text: "Say hi" }] }],
};

/** A provider whose client answers every request with the recording, and what it was asked. */
function setup() {
  const calls: RequestInit[] = [];
  const fetch: FetchLike = async (_url, init) => {
    calls.push(init);
    return new Response(RECORDING, { headers: { "content-type": "text/event-stream" } });
  };
  return {
    provider: new AnthropicProvider(new AnthropicClient({ apiKey: "k", fetch }), {
      thinking: "summarized",
    }),
    calls,
  };
}

async function collect(events: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const collected: StreamEvent[] = [];
  for await (const event of events) collected.push(event);
  return collected;
}

describe("AnthropicProvider", () => {
  test("says that its provider binds reasoning to the conversation it was written in", () => {
    expect(setup().provider.reasoning).toBe("while_unchanged");
  });

  test("sends the request in the wire format and yields the reply's events", async () => {
    const { provider, calls } = setup();

    const events = await collect(provider.stream(REQUEST));

    expect(calls).toHaveLength(1);
    expect(JSON.parse(String(calls[0]?.body))).toEqual({
      model: "claude-opus-5-5",
      max_tokens: 1024,
      thinking: { type: "adaptive", display: "summarized" },
      messages: [{ role: "user", content: "Say hi" }],
      stream: true,
    });
    expect(events[0]?.type).toBe("message_start");
    expect(events.at(-1)).toEqual({ type: "message_end" });
  });

  test("sends nothing until the first event is asked for", () => {
    const { provider, calls } = setup();

    provider.stream(REQUEST);

    expect(calls).toHaveLength(0);
  });

  test("hands the signal to the request", async () => {
    const { provider, calls } = setup();
    const { signal } = new AbortController();

    await collect(provider.stream(REQUEST, { signal }));

    expect(calls[0]?.signal).toBe(signal);
  });

  test("throws from the iteration, and sends nothing, when the request cannot be put on the wire", async () => {
    const { provider, calls } = setup();
    const unsigned = { role: "assistant", blocks: [{ type: "thinking", text: "x" }] } as const;

    const events = provider.stream({ ...REQUEST, messages: [unsigned] });

    await expect(collect(events)).rejects.toBeInstanceOf(UnsendableRequestError);
    expect(calls).toHaveLength(0);
  });
});
