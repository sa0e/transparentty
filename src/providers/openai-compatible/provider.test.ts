import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ApiError } from "../../core/errors.ts";
import type { ModelRequest } from "../../core/provider.ts";
import type { StreamEvent } from "../../core/stream-event.ts";
import type { FetchLike } from "../sse-stream.ts";
import { OpenAiCompatibleClient } from "./client.ts";
import { outlineChatRequest } from "./outline.ts";
import { OpenAiCompatibleProvider } from "./provider.ts";
import { readErrorEnvelope, toChatRequest } from "./wire.ts";

const RECORDING = readFileSync(
  new URL("../../../test/fixtures/openai-compatible/stream-reasoning.sse", import.meta.url),
  "utf8",
);

const REQUEST: ModelRequest = {
  model: "local-model",
  maxTokens: 4000,
  messages: [
    { role: "user", blocks: [{ type: "text", text: "What is a monad?" }] },
    { role: "assistant", blocks: [{ type: "text", text: "A wrapper." }] },
    { role: "user", blocks: [{ type: "text", text: "Shorter." }] },
  ],
};

/** A provider whose endpoint answers with `body` and `status`, and what it was sent. */
function setup(body = RECORDING, status = 200, apiKey?: string) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return new Response(body, {
      status,
      headers: { "content-type": status === 200 ? "text/event-stream" : "application/json" },
    });
  };
  const client = new OpenAiCompatibleClient({
    baseUrl: "http://192.0.2.1:8080/v1/",
    userAgent: "transparentty/test",
    fetch,
    ...(apiKey === undefined ? {} : { apiKey }),
  });
  return { provider: new OpenAiCompatibleProvider(client), calls };
}

async function collect(events: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const collected: StreamEvent[] = [];
  for await (const event of events) collected.push(event);
  return collected;
}

describe("OpenAiCompatibleProvider", () => {
  test("names itself, has no settings, and never takes reasoning back", () => {
    const { provider } = setup();

    expect([provider.name, provider.settings, provider.reasoning]).toEqual([
      "openai-compatible",
      {},
      "never",
    ]);
  });

  test("POSTs the chat request to /chat/completions, streamed, asking for counts", async () => {
    const { provider, calls } = setup(RECORDING, 200, "local-key");

    const events = await collect(provider.stream(REQUEST));

    expect(events.at(-1)).toEqual({ type: "message_end" });
    expect(calls[0]?.url).toBe("http://192.0.2.1:8080/v1/chat/completions");
    // Its own headers; those the runtime would add are `sentHeaders`'s, checked in its tests.
    expect(calls[0]?.init.headers).toMatchObject({
      accept: "text/event-stream",
      authorization: "Bearer local-key",
      "content-type": "application/json",
      "user-agent": "transparentty/test",
    });
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      ...toChatRequest(REQUEST),
      stream: true,
    });
  });

  test("sends no authorization header when there is no key", async () => {
    const { provider, calls } = setup();

    await collect(provider.stream(REQUEST));

    expect(new Headers(calls[0]?.init.headers).has("authorization")).toBe(false);
  });

  test("turns an error response into an ApiError that says whether to try again", async () => {
    const body = JSON.stringify({
      error: { message: "busy", type: "unavailable_error", code: 503 },
    });
    const { provider } = setup(body, 503);

    const failed = collect(provider.stream(REQUEST));

    await expect(failed).rejects.toBeInstanceOf(ApiError);
    await expect(failed).rejects.toMatchObject({
      status: 503,
      errorType: "unavailable_error",
      retryable: true,
      message: "OpenAI-compatible endpoint error 503: busy",
    });
  });
});

describe("toChatRequest", () => {
  test("sends each message's text as its content, asking for token counts", () => {
    expect(toChatRequest({ ...REQUEST, system: ["Be brief.", "In English."] })).toEqual({
      model: "local-model",
      max_tokens: 4000,
      stream_options: { include_usage: true },
      messages: [
        { role: "system", content: "Be brief.\n\nIn English." },
        { role: "user", content: "What is a monad?" },
        { role: "assistant", content: "A wrapper." },
        { role: "user", content: "Shorter." },
      ],
    });
  });

  test("sends reasoning that reached it as reasoning_content", () => {
    const request: ModelRequest = {
      ...REQUEST,
      messages: [
        {
          role: "assistant",
          blocks: [
            { type: "thinking", text: "Hm." },
            { type: "text", text: "Hi" },
          ],
        },
      ],
    };

    expect(toChatRequest(request).messages).toEqual([
      { role: "assistant", content: "Hi", reasoning_content: "Hm." },
    ]);
  });

  test("sets a user's texts apart, and sends a text after a tool's results as the user's next message (ADR-0044)", () => {
    const request: ModelRequest = {
      ...REQUEST,
      messages: [
        {
          role: "user",
          blocks: [
            { type: "text", text: "Read it." },
            { type: "text", text: "The summary." },
          ],
        },
        {
          role: "tool",
          blocks: [
            { type: "tool_result", callId: "c1", text: "noon", failed: false },
            { type: "text", text: "Summarize." },
          ],
        },
      ],
    };

    expect(toChatRequest(request).messages).toEqual([
      { role: "user", content: "Read it.\n\nThe summary." },
      { role: "tool", tool_call_id: "c1", content: "noon" },
      { role: "user", content: "Summarize." },
    ]);
  });
});

describe("readErrorEnvelope", () => {
  test("reads the message, the type and the code, and nothing from a body that is not the envelope", () => {
    const body = { error: { message: "no", type: "invalid_request_error", code: "x" } };
    expect(readErrorEnvelope(body)).toEqual({
      message: "no",
      errorType: "invalid_request_error",
      code: "x",
    });
    expect(readErrorEnvelope("Bad Gateway")).toEqual({
      message: undefined,
      errorType: undefined,
      code: undefined,
    });
  });
});

describe("outlineChatRequest", () => {
  const sent = (body: unknown) => ({
    method: "POST",
    url: "http://192.0.2.1/v1/chat/completions",
    headers: {},
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

  test("reads the request the adapter builds: its settings, and each message as an item", () => {
    const body = { ...toChatRequest(REQUEST), stream: true };

    expect(outlineChatRequest(sent(body))).toEqual({
      settings: [
        { name: "model", value: '"local-model"' },
        { name: "max_tokens", value: "4000" },
        { name: "stream_options", value: '{"include_usage":true}' },
        { name: "stream", value: "true" },
      ],
      items: [
        { role: "user", kind: "text", text: "What is a monad?" },
        { role: "assistant", kind: "text", text: "A wrapper." },
        { role: "user", kind: "text", text: "Shorter." },
      ],
    });
  });

  test("reads reasoning as a thinking item, and keeps a message it does not know whole", () => {
    const body = {
      messages: [
        { role: "assistant", content: "Hi", reasoning_content: "Hm." },
        { role: "user", content: "Me.", name: "pat" },
      ],
    };

    expect(outlineChatRequest(sent(body)).items).toEqual([
      { role: "assistant", kind: "thinking", text: "Hm." },
      { role: "assistant", kind: "text", text: "Hi" },
      { role: "user", kind: "other", text: JSON.stringify(body.messages[1]) },
    ]);
  });

  test("reads the tools offered, a message's calls and a tool's result, each as an item of its own", () => {
    const clock = {
      type: "function",
      function: { name: "clock", description: "The time.", parameters: {} },
    };
    const body = {
      tools: [clock],
      messages: [
        { role: "user", content: "Time?" },
        {
          role: "assistant",
          content: "",
          tool_calls: [
            { id: "x", type: "function", function: { name: "clock", arguments: '{"zone":"UTC"}' } },
          ],
        },
        { role: "tool", tool_call_id: "x", content: "14:05" },
      ],
    };

    const outline = outlineChatRequest(sent(body));

    expect(outline.items).toEqual([
      { role: "", kind: "tool", name: "clock", text: JSON.stringify(clock) },
      { role: "user", kind: "text", text: "Time?" },
      { role: "assistant", kind: "tool_call", name: "clock", callId: "x", text: '{"zone":"UTC"}' },
      { role: "tool", kind: "tool_result", callId: "x", text: "14:05" },
    ]);
    expect(outline.settings.map(({ name }) => name)).not.toContain("tools");
  });

  test("keeps a call it cannot read whole, with the message that holds it", () => {
    const message = { role: "assistant", content: "", tool_calls: [{ id: "x", type: "custom" }] };

    expect(outlineChatRequest(sent({ messages: [message] })).items).toEqual([
      { role: "assistant", kind: "other", text: JSON.stringify(message) },
    ]);
  });

  test("says when the body cannot be read", () => {
    expect(outlineChatRequest(sent("{nope")).unread).toBe("The request body is not JSON.");
  });
});

describe("listModels", () => {
  const LISTED = readFileSync(
    new URL("../../../test/fixtures/openai-compatible/models.json", import.meta.url),
    "utf8",
  );

  test("asks the endpoint's /models with its key, and keeps a name only where it is not the id", async () => {
    const { provider, calls } = setup(LISTED, 200, "local-key");

    expect(await provider.listModels()).toEqual([
      { id: "example-org/Example-Coder-30B-GGUF", name: "Example Coder 30B" },
      { id: "example-org/Example-Small-8B-GGUF" },
    ]);
    expect(calls[0]?.url).toBe("http://192.0.2.1:8080/v1/models");
    expect(calls[0]?.init).toMatchObject({
      method: "GET",
      headers: {
        accept: "application/json",
        authorization: "Bearer local-key",
        "user-agent": "transparentty/test",
      },
    });
  });

  test("keeps a loaded model's window and the most it takes, and none for a model not loaded (ADR-0044)", async () => {
    // The fields the owner's server gave on 2026-11-19, for a loaded model and one not loaded.
    const body = JSON.stringify({
      data: [
        {
          id: "loaded",
          context_length: 8448,
          max_context_length: 8448,
          vram_fit_context_length: 8448,
          native_context_length: 262_144,
          loaded: true,
          status: { value: "loaded" },
        },
        { id: "unloaded", loaded: false, status: { value: "unloaded" } },
        { id: "odd", context_length: 0, native_context_length: "lots" },
      ],
    });
    const { provider } = setup(body);

    expect(await provider.listModels()).toEqual([
      { id: "loaded", inputLimit: 8448, nativeLimit: 262_144 },
      { id: "unloaded" },
      { id: "odd" },
    ]);
  });

  test("throws the endpoint's error for a server without the list, and refuses an answer that is not one", async () => {
    const missing = setup('{"error":{"message":"Not Found"}}', 404);
    expect(await missing.provider.listModels().catch((error: unknown) => error)).toBeInstanceOf(
      ApiError,
    );
    const odd = setup('{"object":"list"}');
    expect(await odd.provider.listModels().catch((error: unknown) => error)).toMatchObject({
      name: "MalformedListError",
    });
  });
});
