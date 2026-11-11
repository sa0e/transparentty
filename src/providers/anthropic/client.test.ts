import { describe, expect, test } from "bun:test";
import basicMessage from "../../../test/fixtures/anthropic/message-basic.json" with {
  type: "json",
};
import { ApiError, NetworkError } from "../../core/errors.ts";
import { ANTHROPIC_VERSION, AnthropicClient, type FetchLike } from "./client.ts";
import { MalformedResponseError, type MessagesRequest } from "./wire.ts";

const REQUEST: MessagesRequest = {
  model: "claude-opus-5-5",
  max_tokens: 1024,
  messages: [{ role: "user", content: "Say hi" }],
};

type RecordedCall = { url: string; init: RequestInit };

/** A fetch stand-in that records what it was asked and answers with a canned result. */
function fakeFetch(respond: () => Response | Promise<Response>) {
  const calls: RecordedCall[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return respond();
  };
  return { fetch, calls };
}

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    ...init,
  });
}

function clientWith(fetch: FetchLike, baseUrl?: string): AnthropicClient {
  return new AnthropicClient({
    apiKey: "test-key",
    fetch,
    ...(baseUrl === undefined ? {} : { baseUrl }),
  });
}

/** Awaits a promise that is expected to reject and returns what it rejected with. */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the promise to reject");
}

describe("AnthropicClient.createMessage: the request", () => {
  test("POSTs the JSON body to /v1/messages with the required headers", async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(basicMessage));

    await clientWith(fetch).createMessage(REQUEST);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.anthropic.com/v1/messages");
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.headers).toEqual({
      "content-type": "application/json",
      "x-api-key": "test-key",
      "anthropic-version": ANTHROPIC_VERSION,
    });
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual(REQUEST);
  });

  test("uses a custom base URL, tolerating a trailing slash", async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(basicMessage));

    await clientWith(fetch, "http://localhost:8080/").createMessage(REQUEST);

    expect(calls[0]?.url).toBe("http://localhost:8080/v1/messages");
  });

  test("passes the caller's abort signal to fetch", async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(basicMessage));
    const controller = new AbortController();

    await clientWith(fetch).createMessage(REQUEST, controller.signal);

    expect(calls[0]?.init.signal).toBe(controller.signal);
  });
});

describe("AnthropicClient.createMessage: outcomes", () => {
  test("returns the validated response on success", async () => {
    const { fetch } = fakeFetch(() => jsonResponse(basicMessage));

    const response = await clientWith(fetch).createMessage(REQUEST);

    expect(response.id).toBe("msg_01HandWrittenFixture");
    expect(response.stop_reason).toBe("end_turn");
  });

  test("turns the API's error envelope into an ApiError", async () => {
    const envelope = {
      type: "error",
      error: { type: "rate_limit_error", message: "Too many requests" },
      request_id: "req_123",
    };
    const { fetch } = fakeFetch(() => jsonResponse(envelope, { status: 429 }));

    const error = await rejection(clientWith(fetch).createMessage(REQUEST));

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

    const error = await rejection(clientWith(fetch).createMessage(REQUEST));

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 502,
      errorType: undefined,
      requestId: "req_from_header",
      message: "Anthropic API error 502: Bad Gateway",
      body: "<html>Bad Gateway</html>",
    });
  });

  test("wraps a failed connection in a NetworkError that keeps the cause", async () => {
    const cause = new TypeError("fetch failed");
    const { fetch } = fakeFetch(() => Promise.reject(cause));

    const error = await rejection(clientWith(fetch).createMessage(REQUEST));

    expect(error).toBeInstanceOf(NetworkError);
    expect((error as NetworkError).cause).toBe(cause);
  });

  test("lets cancellation through untouched instead of reporting a network failure", async () => {
    const abort = new DOMException("The operation was aborted.", "AbortError");
    const { fetch } = fakeFetch(() => Promise.reject(abort));

    const error = await rejection(clientWith(fetch).createMessage(REQUEST));

    expect(error).toBe(abort);
  });

  test("rejects a success response whose body is not JSON", async () => {
    const { fetch } = fakeFetch(() => new Response("not json", { status: 200 }));

    const error = await rejection(clientWith(fetch).createMessage(REQUEST));

    expect(error).toBeInstanceOf(MalformedResponseError);
    expect((error as MalformedResponseError).body).toBe("not json");
  });

  test("never puts the API key in an error message", async () => {
    const { fetch } = fakeFetch(() => jsonResponse({ type: "error" }, { status: 401 }));

    const error = await rejection(clientWith(fetch).createMessage(REQUEST));

    expect(String(error)).not.toContain("test-key");
  });
});
