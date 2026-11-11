import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import basicMessage from "../../../test/fixtures/anthropic/message-basic.json" with {
  type: "json",
};
import { applyStreamEvent, completeReply, EMPTY_DRAFT } from "../../core/accumulator.ts";
import { ApiError, NetworkError, StreamProtocolError } from "../../core/errors.ts";
import type { StreamEvent } from "../../core/stream-event.ts";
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

const RECORDING = readFileSync(
  new URL("../../../test/fixtures/anthropic/stream-thinking-summarized.sse", import.meta.url),
  "utf8",
);

/**
 * A response body delivered one piece per read, cut wherever the test says.
 * An `Error` among the pieces breaks the body off at that point.
 */
function bodyOf(
  pieces: readonly (string | Uint8Array | Error)[],
  onCancel: () => void = () => {},
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let next = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const piece = pieces[next];
      next += 1;
      if (piece === undefined) controller.close();
      else if (piece instanceof Error) controller.error(piece);
      else controller.enqueue(typeof piece === "string" ? encoder.encode(piece) : piece);
    },
    cancel: onCancel,
  });
}

function streamResponse(body: ReadableStream<Uint8Array>): Response {
  return new Response(body, { headers: { "content-type": "text/event-stream; charset=utf-8" } });
}

/** Cuts text into pieces of `size` characters. */
function inPieces(text: string, size: number): string[] {
  const pieces: string[] = [];
  for (let at = 0; at < text.length; at += size) pieces.push(text.slice(at, at + size));
  return pieces;
}

async function collect(events: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const collected: StreamEvent[] = [];
  for await (const event of events) collected.push(event);
  return collected;
}

/** One complete SSE record carrying the given event. */
function record(data: { type: string }): string {
  return `event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`;
}

const TEXT_DELTA = {
  type: "content_block_delta",
  index: 0,
  delta: { type: "text_delta", text: "né ✓" },
};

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

describe("AnthropicClient.streamMessage: the request", () => {
  test("sends nothing until the first event is asked for", async () => {
    const { fetch, calls } = fakeFetch(() => streamResponse(bodyOf([RECORDING])));

    const events = clientWith(fetch).streamMessage(REQUEST);
    expect(calls).toHaveLength(0);

    await events.next();
    expect(calls).toHaveLength(1);
    await events.return(undefined);
  });

  test("POSTs the same request with stream: true added", async () => {
    const { fetch, calls } = fakeFetch(() => streamResponse(bodyOf([RECORDING])));
    const controller = new AbortController();

    await collect(clientWith(fetch).streamMessage(REQUEST, controller.signal));

    expect(calls[0]?.url).toBe("https://api.anthropic.com/v1/messages");
    expect(calls[0]?.init.headers).toMatchObject({ "x-api-key": "test-key" });
    expect(calls[0]?.init.signal).toBe(controller.signal);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ ...REQUEST, stream: true });
  });
});

describe("AnthropicClient.streamMessage: outcomes", () => {
  test("yields the recorded reply, however the body is cut into pieces", async () => {
    for (const size of [1, 7, 64, RECORDING.length]) {
      const { fetch } = fakeFetch(() => streamResponse(bodyOf(inPieces(RECORDING, size))));

      const events = await collect(clientWith(fetch).streamMessage(REQUEST));
      const reply = completeReply(events.reduce(applyStreamEvent, EMPTY_DRAFT));

      expect(reply.id).toBe("msg_01RecordedStream");
      expect(reply.blocks.at(-1)).toEqual({ type: "text", text: "Hello there, how are you?" });
      expect(reply.stopReason).toBe("end_turn");
    }
  });

  test("keeps a character whose bytes are split across two pieces", async () => {
    const bytes = new TextEncoder().encode(record(TEXT_DELTA));

    for (let cut = 1; cut < bytes.length; cut += 1) {
      const pieces = [bytes.slice(0, cut), bytes.slice(cut)];
      const { fetch } = fakeFetch(() => streamResponse(bodyOf(pieces)));

      const events = await collect(clientWith(fetch).streamMessage(REQUEST));

      expect(events).toEqual([{ type: "text_delta", index: 0, text: "né ✓" }]);
    }
  });

  test("turns an error status into an ApiError, as the buffered call does", async () => {
    const envelope = { type: "error", error: { type: "rate_limit_error", message: "Slow down" } };
    const { fetch } = fakeFetch(() => jsonResponse(envelope, { status: 429 }));

    const error = await rejection(collect(clientWith(fetch).streamMessage(REQUEST)));

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 429, errorType: "rate_limit_error" });
  });

  test("wraps a failed connection in a NetworkError and lets cancellation through", async () => {
    const cause = new TypeError("fetch failed");
    const abort = new DOMException("The operation was aborted.", "AbortError");
    const failing = fakeFetch(() => Promise.reject(cause));
    const cancelled = fakeFetch(() => Promise.reject(abort));

    const error = await rejection(collect(clientWith(failing.fetch).streamMessage(REQUEST)));

    expect(error).toBeInstanceOf(NetworkError);
    expect((error as NetworkError).cause).toBe(cause);
    expect(await rejection(collect(clientWith(cancelled.fetch).streamMessage(REQUEST)))).toBe(
      abort,
    );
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

  test("treats a body that ends in the middle of an event as a network failure", async () => {
    const cutOff = record(TEXT_DELTA) + record(TEXT_DELTA).slice(0, 40);
    const { fetch } = fakeFetch(() => streamResponse(bodyOf([cutOff])));

    const error = await rejection(collect(clientWith(fetch).streamMessage(REQUEST)));

    expect(error).toBeInstanceOf(NetworkError);
    expect(String(error)).toContain("ended in the middle of an event");
  });

  test("leaves a body that ends between events, without message_stop, to the accumulator", async () => {
    const withoutEnd = RECORDING.slice(0, RECORDING.indexOf("event: message_stop"));
    const { fetch } = fakeFetch(() => streamResponse(bodyOf([withoutEnd])));

    const events = await collect(clientWith(fetch).streamMessage(REQUEST));

    expect(events.at(-1)?.type).toBe("message_delta");
    expect(() => completeReply(events.reduce(applyStreamEvent, EMPTY_DRAFT))).toThrow(
      StreamProtocolError,
    );
  });

  test("wraps a body that breaks off while being read, keeping the cause", async () => {
    const cause = new TypeError("terminated");
    const { fetch } = fakeFetch(() => streamResponse(bodyOf([record(TEXT_DELTA), cause])));

    const error = await rejection(collect(clientWith(fetch).streamMessage(REQUEST)));

    expect(error).toBeInstanceOf(NetworkError);
    expect((error as NetworkError).cause).toBe(cause);
  });

  test("yields nothing for a success response that has no body", async () => {
    const { fetch } = fakeFetch(() => new Response(null, { status: 200 }));

    expect(await collect(clientWith(fetch).streamMessage(REQUEST))).toEqual([]);
  });
});

describe("AnthropicClient.streamMessage: reporting to the wire observer", () => {
  /** The observer's reports as event names, the way most tests here compare them. */
  const names = (reports: Report[]): string[] => reports.map((report) => report.event);

  test("reports every piece as it was delivered, then the end", async () => {
    const pieces = inPieces(RECORDING, 500);
    const { fetch } = fakeFetch(() => streamResponse(bodyOf(pieces)));
    const { observer, reports } = recordingObserver();

    await collect(observedClient(fetch, observer).streamMessage(REQUEST));

    expect(names(reports)).toEqual(["sent", "started", ...pieces.map(() => "chunk"), "ended"]);
    expect(reports.flatMap((report) => (report.event === "chunk" ? [report.text] : []))).toEqual(
      pieces,
    );
    expect(reports[0]?.request.body).toBe(JSON.stringify({ ...REQUEST, stream: true }));
    expect(JSON.stringify(reports)).not.toContain("test-key");
  });

  test("reports a piece before the events it completes are handed out", async () => {
    const { fetch } = fakeFetch(() => streamResponse(bodyOf([record(TEXT_DELTA)])));
    const { observer, reports } = recordingObserver();

    const events = observedClient(fetch, observer).streamMessage(REQUEST);
    await events.next();

    expect(names(reports)).toEqual(["sent", "started", "chunk"]);
    await events.return(undefined);
  });

  test("reports an error status in full, to its end", async () => {
    const { fetch } = fakeFetch(() => jsonResponse({ type: "error" }, { status: 500 }));
    const { observer, reports } = recordingObserver();

    await rejection(collect(observedClient(fetch, observer).streamMessage(REQUEST)));

    expect(names(reports)).toEqual(["sent", "started", "chunk", "ended"]);
  });

  test("reports a mid-stream error as the reason reading stopped", async () => {
    const overloaded = {
      type: "error",
      error: { type: "overloaded_error", message: "Overloaded" },
    };
    const { fetch } = fakeFetch(() => streamResponse(bodyOf([record(overloaded)])));
    const { observer, reports } = recordingObserver();

    const error = await rejection(collect(observedClient(fetch, observer).streamMessage(REQUEST)));

    expect(names(reports)).toEqual(["sent", "started", "chunk", "failed"]);
    expect(reports.at(-1)).toMatchObject({ error });
  });

  test("reports a body cut off mid-event as a failure, never as ended", async () => {
    const { fetch } = fakeFetch(() => streamResponse(bodyOf(["event: content_bl"])));
    const { observer, reports } = recordingObserver();

    await rejection(collect(observedClient(fetch, observer).streamMessage(REQUEST)));

    expect(names(reports)).toEqual(["sent", "started", "chunk", "failed"]);
  });

  test("reports a body that breaks off with the original cause", async () => {
    const cause = new TypeError("terminated");
    const { fetch } = fakeFetch(() => streamResponse(bodyOf([record(TEXT_DELTA), cause])));
    const { observer, reports } = recordingObserver();

    await rejection(collect(observedClient(fetch, observer).streamMessage(REQUEST)));

    expect(names(reports)).toEqual(["sent", "started", "chunk", "failed"]);
    expect(reports.at(-1)).toMatchObject({ error: cause });
  });

  test("reports a caller that stops early, and cancels the rest of the body", async () => {
    let cancelled = false;
    const body = bodyOf([record(TEXT_DELTA), record(TEXT_DELTA)], () => {
      cancelled = true;
    });
    const { fetch } = fakeFetch(() => streamResponse(body));
    const { observer, reports } = recordingObserver();

    for await (const _event of observedClient(fetch, observer).streamMessage(REQUEST)) break;

    expect(names(reports)).toEqual(["sent", "started", "chunk", "failed"]);
    expect(reports.at(-1)).toMatchObject({
      error: { message: "the caller stopped reading before the response ended" },
    });
    expect(cancelled).toBe(true);
  });
});
