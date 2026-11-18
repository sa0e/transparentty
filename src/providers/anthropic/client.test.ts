import { describe, expect, test } from "bun:test";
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
import { ApiError } from "../../core/errors.ts";
import type { StreamEvent } from "../../core/stream-event.ts";
import { REDACTED } from "../../core/wire-observer.ts";
import { ANTHROPIC_VERSION, AnthropicClient, type FetchLike } from "./client.ts";
import type { MessagesRequest } from "./wire.ts";

// What is Anthropic's own: its address, headers, error envelope and in-stream
// error. Sending, reading the stream and reporting it are tested once, beside
// the shared code (`../sse-stream.test.ts`); what every adapter must do is
// checked by the contract suite (`../contract.test.ts`).

const REQUEST: MessagesRequest = {
  model: "claude-opus-5-5",
  max_tokens: 1024,
  messages: [{ role: "user", content: "Say hi" }],
};

function clientWith(fetch: FetchLike, baseUrl?: string): AnthropicClient {
  return new AnthropicClient({
    apiKey: "test-key",
    fetch,
    ...(baseUrl === undefined ? {} : { baseUrl }),
  });
}

const RECORDING = recording("anthropic/stream-thinking-summarized.sse");

/** One complete SSE record carrying the given event. */
function record(data: { type: string }): string {
  return `event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`;
}

const TEXT_DELTA = {
  type: "content_block_delta",
  index: 0,
  delta: { type: "text_delta", text: "né ✓" },
};

describe("AnthropicClient.streamMessage: the request", () => {
  test("POSTs the same request with stream: true added", async () => {
    const { fetch, calls } = fakeFetch(() => streamResponse(bodyOf([RECORDING])));
    const controller = new AbortController();

    await collect(clientWith(fetch).streamMessage(REQUEST, { signal: controller.signal }));

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.anthropic.com/v1/messages");
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.headers).toEqual({
      "content-type": "application/json",
      "x-api-key": "test-key",
      "anthropic-version": ANTHROPIC_VERSION,
    });
    expect(calls[0]?.init.signal).toBe(controller.signal);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ ...REQUEST, stream: true });
  });
});

describe("AnthropicClient.streamMessage: the base URL", () => {
  test("uses a custom base URL, tolerating a trailing slash", async () => {
    const { fetch, calls } = fakeFetch(() => streamResponse(bodyOf([RECORDING])));

    await collect(clientWith(fetch, "http://localhost:8080/").streamMessage(REQUEST));

    expect(calls[0]?.url).toBe("http://localhost:8080/v1/messages");
  });
});

describe("AnthropicClient.streamMessage: outcomes", () => {
  test("turns the API's error envelope into an ApiError", async () => {
    const envelope = {
      type: "error",
      error: { type: "rate_limit_error", message: "Too many requests" },
      request_id: "req_123",
    };
    const { fetch } = fakeFetch(() => jsonResponse(envelope, { status: 429 }));

    const error = await rejection(collect(clientWith(fetch).streamMessage(REQUEST)));

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 429,
      errorType: "rate_limit_error",
      requestId: "req_123",
      message: "Anthropic API error 429: Too many requests",
      body: JSON.stringify(envelope),
    });
  });

  test("still produces an ApiError when the error body is not the documented JSON", async () => {
    const { fetch } = fakeFetch(
      () =>
        new Response("<html>Bad Gateway</html>", {
          status: 502,
          statusText: "Bad Gateway",
          headers: { "request-id": "req_from_header" },
        }),
    );

    const error = await rejection(collect(clientWith(fetch).streamMessage(REQUEST)));

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 502,
      errorType: undefined,
      requestId: "req_from_header",
      message: "Anthropic API error 502: Bad Gateway",
      body: "<html>Bad Gateway</html>",
    });
  });

  test("never puts the API key in an error message", async () => {
    const { fetch } = fakeFetch(() => jsonResponse({ type: "error" }, { status: 401 }));

    const error = await rejection(collect(clientWith(fetch).streamMessage(REQUEST)));

    expect(String(error)).not.toContain("test-key");
  });

  test("throws the provider's mid-stream error after the events before it", async () => {
    const overloaded = {
      type: "error",
      error: { type: "overloaded_error", message: "Overloaded" },
    };
    const { fetch } = fakeFetch(() =>
      streamResponse(bodyOf([record(TEXT_DELTA), record(overloaded), record(TEXT_DELTA)])),
    );
    const seen: StreamEvent[] = [];

    const error = await rejection(
      (async () => {
        for await (const event of clientWith(fetch).streamMessage(REQUEST)) seen.push(event);
      })(),
    );

    expect(seen).toHaveLength(1);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: undefined, errorType: "overloaded_error" });
  });
});

describe("AnthropicClient.streamMessage: reporting to the wire observer", () => {
  test("reports to the observer the call brings", async () => {
    const { fetch } = fakeFetch(() => streamResponse(bodyOf([RECORDING])));
    const { observer, reports } = recordingObserver();

    await collect(clientWith(fetch).streamMessage(REQUEST, { observer }));

    expect(names(reports)).toEqual(["sent", "started", "chunk", "ended"]);
  });

  test("reports a failed call to the observer the call brought", async () => {
    const { fetch } = fakeFetch(() => {
      throw new TypeError("fetch failed");
    });
    const { observer, reports } = recordingObserver();

    await rejection(collect(clientWith(fetch).streamMessage(REQUEST, { observer })));

    expect(names(reports)).toEqual(["sent", "failed"]);
  });

  test("reports the request as sent, with the API key redacted", async () => {
    const { fetch } = fakeFetch(() => streamResponse(bodyOf([RECORDING])));
    const { observer, reports } = recordingObserver();

    await collect(clientWith(fetch).streamMessage(REQUEST, { observer }));

    expect(reports[0]?.request).toEqual({
      method: "POST",
      url: "https://api.anthropic.com/v1/messages",
      headers: {
        "content-type": "application/json",
        "x-api-key": REDACTED,
        "anthropic-version": ANTHROPIC_VERSION,
      },
      body: JSON.stringify({ ...REQUEST, stream: true }),
    });
    expect(JSON.stringify(reports)).not.toContain("test-key");
  });
});

describe("listModels", () => {
  const LISTED = JSON.parse(recording("anthropic/models.json")) as {
    data: Array<{ id: string }>;
  };

  test("asks for the models with the key and version, and reads each one's name, whether it takes adaptive thinking, and its input limit", async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(LISTED));
    const { observer, reports } = recordingObserver();

    const models = await clientWith(fetch).listModels({ observer });

    expect(calls[0]?.url).toBe("https://api.anthropic.com/v1/models");
    expect(calls[0]?.init).toMatchObject({
      method: "GET",
      headers: { "x-api-key": "test-key", "anthropic-version": ANTHROPIC_VERSION },
    });
    expect(models).toHaveLength(14);
    expect(models.find(({ id }) => id === "claude-opus-5-5")).toEqual({
      id: "claude-opus-5-5",
      name: "Claude Opus 5.5",
      reasons: true,
      inputLimit: 1_000_000,
      efforts: ["low", "medium", "high", "xhigh", "max"],
    });
    const haiku = models.find(({ id }) => id === "claude-haiku-4-5-20251001");
    expect(haiku).toMatchObject({ reasons: false, inputLimit: 200_000 });
    // Its list says it takes no effort level, so it has none.
    expect(haiku).not.toHaveProperty("efforts");
    expect(names(reports)).toEqual(["sent", "started", "chunk", "ended"]);
    expect(reports[0]?.request).toMatchObject({ method: "GET", body: "" });
    expect(reports[0]?.request.headers["x-api-key"]).toBe(REDACTED);
  });

  test("follows the pages while the list says it has more", async () => {
    const pages = [
      { data: [{ id: "a" }], has_more: true, last_id: "a" },
      { data: [{ id: "b" }], has_more: false, last_id: "b" },
    ];
    let page = 0;
    const { fetch, calls } = fakeFetch(() => jsonResponse(pages[page++]));

    expect(await clientWith(fetch).listModels()).toEqual([{ id: "a" }, { id: "b" }]);
    expect(calls.map(({ url }) => url)).toEqual([
      "https://api.anthropic.com/v1/models",
      "https://api.anthropic.com/v1/models?after_id=a",
    ]);
  });

  test("keeps an input limit only when it is a whole number above nought, and the model either way", async () => {
    const limits = [4096, "4096", 0, -5, 1.5, null];
    const page = {
      data: limits.map((limit, index) => ({ id: `m${index}`, max_input_tokens: limit })),
    };
    const { fetch } = fakeFetch(() => jsonResponse(page));

    expect(await clientWith(fetch).listModels()).toEqual([
      { id: "m0", inputLimit: 4096 },
      { id: "m1" },
      { id: "m2" },
      { id: "m3" },
      { id: "m4" },
      { id: "m5" },
    ]);
  });

  test("throws the API's error for an error status, and refuses an answer that is not a list", async () => {
    const refused = fakeFetch(() =>
      jsonResponse(
        { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } },
        { status: 401 },
      ),
    );
    const error = await rejection(clientWith(refused.fetch).listModels());
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 401, retryable: false });

    const odd = fakeFetch(() => jsonResponse({ models: [] }));
    expect(await rejection(clientWith(odd.fetch).listModels())).toMatchObject({
      name: "MalformedResponseError",
    });
  });
});
