import { describe, expect, test } from "bun:test";
import basicMessage from "../../../test/fixtures/anthropic/message-basic.json" with {
  type: "json",
};
import { ApiError, NetworkError } from "../../core/errors.ts";
import {
  REDACTED,
  type WireObserver,
  type WireRequest,
  type WireResponseStart,
} from "../../core/wire-observer.ts";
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

    expect(response.id).toBe("msg_01RecordedFixture");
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

describe("AnthropicClient.createMessage: reporting to the wire observer", () => {
  type Report =
    | { event: "sent"; request: WireRequest }
    | { event: "started"; request: WireRequest; response: WireResponseStart }
    | { event: "chunk"; request: WireRequest; text: string }
    | { event: "ended"; request: WireRequest }
    | { event: "failed"; request: WireRequest; error: unknown };

  function recordingObserver() {
    const reports: Report[] = [];
    const observer: WireObserver = {
      requestSent: (request) => reports.push({ event: "sent", request }),
      responseStarted: (request, response) => reports.push({ event: "started", request, response }),
      responseChunk: (request, text) => reports.push({ event: "chunk", request, text }),
      responseEnded: (request) => reports.push({ event: "ended", request }),
      requestFailed: (request, error) => reports.push({ event: "failed", request, error }),
    };
    return { observer, reports };
  }

  function observedClient(fetch: FetchLike, observer: WireObserver): AnthropicClient {
    return new AnthropicClient({ apiKey: "test-key", fetch, observer });
  }

  test("reports the request with the API key redacted, then the response from start to end", async () => {
    const { fetch } = fakeFetch(() => jsonResponse(basicMessage, { status: 200 }));
    const { observer, reports } = recordingObserver();

    await observedClient(fetch, observer).createMessage(REQUEST);

    expect(reports.map((report) => report.event)).toEqual(["sent", "started", "chunk", "ended"]);
    expect(reports[0]?.request).toEqual({
      method: "POST",
      url: "https://api.anthropic.com/v1/messages",
      headers: {
        "content-type": "application/json",
        "x-api-key": REDACTED,
        "anthropic-version": ANTHROPIC_VERSION,
      },
      body: JSON.stringify(REQUEST),
    });
    expect(reports[1]).toMatchObject({
      response: { status: 200, headers: { "content-type": "application/json" } },
    });
    expect(reports[2]).toMatchObject({ text: JSON.stringify(basicMessage) });
  });

  test("pairs every report with its request by passing the same object", async () => {
    const { fetch } = fakeFetch(() => jsonResponse(basicMessage));
    const { observer, reports } = recordingObserver();

    await observedClient(fetch, observer).createMessage(REQUEST);

    expect(reports).toHaveLength(4);
    for (const report of reports) {
      expect(report.request).toBe(reports[0]?.request as WireRequest);
    }
  });

  test("still sends the real API key to the server", async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(basicMessage));
    const { observer } = recordingObserver();

    await observedClient(fetch, observer).createMessage(REQUEST);

    expect(calls[0]?.init.headers).toMatchObject({ "x-api-key": "test-key" });
  });

  test("reports an error response in full, to its end, before the call throws", async () => {
    const { fetch } = fakeFetch(() => new Response("<html>Bad Gateway</html>", { status: 502 }));
    const { observer, reports } = recordingObserver();

    await rejection(observedClient(fetch, observer).createMessage(REQUEST));

    expect(reports.map((report) => report.event)).toEqual(["sent", "started", "chunk", "ended"]);
    expect(reports[1]).toMatchObject({ response: { status: 502 } });
    expect(reports[2]).toMatchObject({ text: "<html>Bad Gateway</html>" });
  });

  test("reports no chunk for a response without a body", async () => {
    const { fetch } = fakeFetch(() => new Response(null, { status: 500 }));
    const { observer, reports } = recordingObserver();

    await rejection(observedClient(fetch, observer).createMessage(REQUEST));

    expect(reports.map((report) => report.event)).toEqual(["sent", "started", "ended"]);
  });

  test("reports a failed connection", async () => {
    const cause = new TypeError("fetch failed");
    const { fetch } = fakeFetch(() => Promise.reject(cause));
    const { observer, reports } = recordingObserver();

    await rejection(observedClient(fetch, observer).createMessage(REQUEST));

    expect(reports.map((report) => report.event)).toEqual(["sent", "failed"]);
    expect(reports[1]).toMatchObject({ error: cause });
  });

  test("reports a body that breaks off as a failure after the response started", async () => {
    const cause = new TypeError("terminated");
    const brokenBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"id":'));
        controller.error(cause);
      },
    });
    const { fetch } = fakeFetch(() => new Response(brokenBody, { status: 200 }));
    const { observer, reports } = recordingObserver();

    const error = await rejection(observedClient(fetch, observer).createMessage(REQUEST));

    expect(reports.map((report) => report.event)).toEqual(["sent", "started", "failed"]);
    expect(reports[2]).toMatchObject({ error: cause });
    expect(error).toBeInstanceOf(NetworkError);
    expect((error as NetworkError).cause).toBe(cause);
  });

  test("reports a cancelled call, so nothing ends off the record", async () => {
    const abort = new DOMException("The operation was aborted.", "AbortError");
    const { fetch } = fakeFetch(() => Promise.reject(abort));
    const { observer, reports } = recordingObserver();

    await rejection(observedClient(fetch, observer).createMessage(REQUEST));

    expect(reports[1]).toMatchObject({ event: "failed", error: abort });
  });

  test("never lets the API key reach the observer", async () => {
    const { fetch } = fakeFetch(() => jsonResponse(basicMessage));
    const { observer, reports } = recordingObserver();

    await observedClient(fetch, observer).createMessage(REQUEST);

    expect(JSON.stringify(reports)).not.toContain("test-key");
  });
});
