import { describe, expect, test } from "bun:test";
import { APIConnectionError, APIError, APIUserAbortError } from "@anthropic-ai/sdk";
import {
  bodyOf,
  collect,
  fakeFetch,
  jsonResponse,
  names,
  recording,
  recordingObserver,
  rejection,
  streamResponse,
} from "../../../test/fixtures/wire.ts";
import { ApiError, NetworkError } from "../../core/errors.ts";
import type { ModelRequest } from "../../core/provider.ts";
import { ABANDONED } from "../sse-stream.ts";
import { AnthropicSdkProvider, toCoreError } from "./provider.ts";
import { ANTHROPIC_VERSION, MalformedResponseError } from "./wire.ts";

const PROMPT: ModelRequest = {
  model: "claude-opus-5-5",
  maxTokens: 100,
  messages: [{ role: "user", blocks: [{ type: "text", text: "Say hi." }] }],
};
const KEY = "sdk-test-key-58c1e0d2a4b9";
const build = (respond: Parameters<typeof fakeFetch>[0]) => {
  const { fetch, calls } = fakeFetch(respond);
  return {
    provider: new AnthropicSdkProvider({ apiKey: KEY, fetch }, { thinking: "summarized" }),
    calls,
  };
};

describe("AnthropicSdkProvider", () => {
  test("is anthropic, with Anthropic's rule for reasoning and its cache markers", () => {
    const { provider } = build(() => jsonResponse({}));
    expect([provider.name, provider.reasoning, provider.cacheMarkers]).toEqual([
      "anthropic",
      "while_unchanged",
      true,
    ]);
  });

  test("tries once: an overloaded answer is the core's to try again, not the SDK's", async () => {
    const { provider, calls } = build(() =>
      jsonResponse(
        { type: "error", error: { type: "overloaded_error", message: "Overloaded" } },
        { status: 529, headers: { "retry-after": "3", "content-type": "application/json" } },
      ),
    );

    const error = await rejection(collect(provider.stream(PROMPT)));

    expect(calls).toHaveLength(1);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 529,
      errorType: "overloaded_error",
      retryable: true,
      retryAfterMs: 3000,
      message: "Anthropic API error 529: Overloaded",
    });
  });

  test("sends to the base URL it is given, with the key, and reports the exchange with the key redacted", async () => {
    const { fetch, calls } = fakeFetch(
      () =>
        new Response(recording("anthropic/stream-thinking-summarized.sse"), {
          headers: { "content-type": "text/event-stream" },
        }),
    );
    const provider = new AnthropicSdkProvider(
      { apiKey: KEY, baseUrl: "http://127.0.0.1:9", fetch },
      { thinking: "summarized" },
    );
    const { observer, reports } = recordingObserver();

    const events = await collect(provider.stream(PROMPT, { observer }));

    expect(calls[0]?.url).toBe("http://127.0.0.1:9/v1/messages");
    // The SDK sends the key as a bearer token, which the report redacts as it does x-api-key.
    expect(new Headers(calls[0]?.init.headers).get("authorization")).toBe(`Bearer ${KEY}`);
    // The SDK fixes the API version in its code: an update that moves it fails here.
    expect(new Headers(calls[0]?.init.headers).get("anthropic-version")).toBe(ANTHROPIC_VERSION);
    expect(names(reports).at(0)).toBe("sent");
    expect(names(reports).at(-1)).toBe("ended");
    expect(JSON.stringify(reports)).not.toContain(KEY);
    expect(events.at(-1)).toEqual({ type: "message_end" });
  });

  test("reads the model list through the SDK, each model as readModels reads it", async () => {
    const { provider } = build(() => jsonResponse(JSON.parse(recording("anthropic/models.json"))));

    const models = await provider.listModels();

    expect(models.length).toBeGreaterThan(0);
    expect(models.find(({ id }) => id === "claude-opus-5-5")).toMatchObject({
      inputLimit: expect.any(Number),
      // Its output limit, which a request to it asks for (ADR-0043).
      outputLimit: 128_000,
    });
  });

  test("keeps a model whose output limit is odd, without the limit", async () => {
    const odd = {
      data: [
        { id: "a", max_tokens: 0 },
        { id: "b", max_tokens: "lots" },
      ],
    };
    const { provider } = build(() => jsonResponse(odd));

    expect(await provider.listModels()).toEqual([{ id: "a" }, { id: "b" }]);
  });
});

describe("AnthropicSdkProvider, when the body goes wrong after a success status", () => {
  const served = recording("anthropic/stream-thinking-summarized.sse");
  /** The recording's first record, its message_start, with the blank line that ends it. */
  const first = served.slice(0, served.indexOf("\n\n") + 2);

  test("turns a body that breaks off into a NetworkError that keeps the cause, before its first event and after it", async () => {
    for (const before of [[], [first]]) {
      const cause = new TypeError("The socket connection was closed unexpectedly");
      const { provider } = build(() => streamResponse(bodyOf([...before, cause])));

      const error = await rejection(collect(provider.stream(PROMPT)));

      expect(error).toBeInstanceOf(NetworkError);
      expect(error).toMatchObject({
        message: "Request to Anthropic failed before a complete response was received",
        cause,
      });
    }
  });

  test("turns a record that is not JSON into a MalformedResponseError", async () => {
    const bad = "event: content_block_delta\ndata: {not json\n\n";
    const { provider } = build(() => streamResponse(bodyOf([first, bad])));

    const error = await rejection(collect(provider.stream(PROMPT)));

    expect(error).toBeInstanceOf(MalformedResponseError);
    expect(error).toMatchObject({
      message: "Malformed Messages API response: event data is not valid JSON",
    });
  });

  test("ends a call stopped while it streams with the call's own abort", async () => {
    const { provider } = build((init) => streamResponse(stalledAfter(first, init.signal)));
    const controller = new AbortController();

    const events = provider.stream(PROMPT, { signal: controller.signal });
    expect((await events.next()).value).toMatchObject({ type: "message_start" });
    controller.abort();

    expect(await rejection(collect(events))).toBe(controller.signal.reason);
  });

  test("passes its own mapping's error as it is, not as a failed connection", async () => {
    const odd = 'event: message_start\ndata: {"type":"message_start","message":{}}\n\n';
    const { provider } = build(() => streamResponse(bodyOf([odd])));

    const error = await rejection(collect(provider.stream(PROMPT)));

    expect(error).toBeInstanceOf(MalformedResponseError);
    expect(error).toMatchObject({
      message: "Malformed Messages API response: message_start has no message id and model",
    });
  });

  test("cancels the body, and reports it abandoned, when its caller stops reading", async () => {
    let cancelled = false;
    const { provider } = build(() =>
      streamResponse(bodyOf([first, served.slice(first.length)], () => (cancelled = true))),
    );
    const { observer, reports } = recordingObserver();

    const events = provider.stream(PROMPT, { observer });
    await events.next();
    await events.return(undefined);

    expect(cancelled).toBe(true);
    expect(reports.at(-1)).toMatchObject({ event: "failed", error: { message: ABANDONED } });
  });

  test("turns a model list that breaks off into a NetworkError, and one that is not JSON into a MalformedResponseError", async () => {
    const cause = new TypeError("The socket connection was closed unexpectedly");
    const listOf = (body: ReadableStream<Uint8Array> | string) => () =>
      new Response(body, { headers: { "content-type": "application/json" } });

    const broken = await rejection(
      build(listOf(bodyOf(['{"data": [', cause]))).provider.listModels(),
    );
    const garbled = await rejection(build(listOf("{not json")).provider.listModels());

    expect(broken).toBeInstanceOf(NetworkError);
    expect(broken).toMatchObject({ cause });
    expect(garbled).toBeInstanceOf(MalformedResponseError);
    expect(garbled).toMatchObject({
      message: 'Malformed Messages API response: A list of models has no "data" array',
    });
  });
});

/**
 * A body that serves `text`, then waits until `signal` fires and breaks off
 * with its reason, as the runtime's body does when its request is stopped.
 */
function stalledAfter(
  text: string,
  signal: AbortSignal | null | undefined,
): ReadableStream<Uint8Array> {
  let started = false;
  return new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (!started) {
          started = true;
          controller.enqueue(new TextEncoder().encode(text));
          return;
        }
        return new Promise<void>((resolve) => {
          const stop = () => {
            controller.error(signal?.reason);
            resolve();
          };
          if (signal?.aborted === true) stop();
          else signal?.addEventListener("abort", stop, { once: true });
        });
      },
    },
    { highWaterMark: 0 },
  );
}

describe("toCoreError", () => {
  test("keeps an abort the runtime's, with the call's own reason", () => {
    const controller = new AbortController();
    controller.abort();
    expect(toCoreError(new APIUserAbortError(), controller.signal)).toBe(controller.signal.reason);
    expect(toCoreError(new APIUserAbortError(), undefined)).toMatchObject({ name: "AbortError" });
  });

  test("makes a failed connection a NetworkError that keeps what fetch threw", () => {
    const cause = new TypeError("fetch failed");
    const error = toCoreError(new APIConnectionError({ cause }), undefined);
    expect(error).toBeInstanceOf(NetworkError);
    expect((error as NetworkError).cause).toBe(cause);
  });

  test("makes an error reported mid-stream the one stream.ts builds for its record", () => {
    const body = { type: "error", error: { type: "overloaded_error", message: "Overloaded" } };
    const error = toCoreError(new APIError(undefined, body, undefined, undefined), undefined);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: undefined,
      errorType: "overloaded_error",
      retryable: true,
      message: "Anthropic API error during the stream: Overloaded",
    });
  });

  // Anthropic's answer to A2's probe on 2026-11-19, its request id left out (ADR-0044).
  const tooLong = {
    type: "error",
    error: {
      type: "invalid_request_error",
      message: "prompt is too long: 212509 tokens > 200000 maximum",
    },
  };

  test("marks a request refused as longer than the model's window, before the stream or in it", () => {
    const refused = toCoreError(new APIError(400, tooLong, undefined, new Headers()), undefined);
    expect(refused).toMatchObject({ status: 400, window: true, retryable: false });
    const inStream = toCoreError(new APIError(undefined, tooLong, undefined, undefined), undefined);
    expect(inStream).toMatchObject({ status: undefined, window: true });
  });

  test("leaves any other refused request unmarked", () => {
    const body = {
      type: "error",
      error: { type: "invalid_request_error", message: "messages: roles must alternate" },
    };
    const error = toCoreError(new APIError(400, body, undefined, new Headers()), undefined);
    expect(error).toMatchObject({ status: 400, window: false });
  });

  // The refusal Anthropic's documentation gives for the tier's monthly spend cap (ADR-0056).
  const spendCap = {
    type: "error",
    error: {
      type: "rate_limit_error",
      message:
        "You have reached your API usage limits: your organization has crossed its monthly API usage threshold, set based on your organization's API tier. You will regain access on 2026-09-01 at 00:00 UTC.",
      details: { error_code: "enforced_spend_limit_reached" },
    },
  };
  const busy = { type: "error", error: { type: "rate_limit_error", message: "Too many requests" } };

  test("does not try again a refusal at the spend cap, which passes only when the month turns", () => {
    const capped = toCoreError(new APIError(429, spendCap, undefined, new Headers()), undefined);
    expect(capped).toMatchObject({ status: 429, errorType: "rate_limit_error", retryable: false });
    const limited = toCoreError(new APIError(429, busy, undefined, new Headers()), undefined);
    expect(limited).toMatchObject({ status: 429, retryable: true });
  });

  test("passes any other error as it is", () => {
    const mine = new Error("our own mapping's");
    expect(toCoreError(mine, undefined)).toBe(mine);
  });
});
