import { describe, expect, test } from "bun:test";
import {
  bodyOf,
  collect,
  fakeFetch,
  inPieces,
  names,
  recording,
  recordingObserver,
  rejection,
  streamResponse,
} from "../../test/fixtures/wire.ts";
import { ApiError, NetworkError } from "../core/errors.ts";
import type { SseRecord } from "../core/sse.ts";
import { silentWireObserver, type WireObserver, type WireRequest } from "../core/wire-observer.ts";
import {
  type FetchLike,
  isPassingStatus,
  readRetryAfter,
  streamServerSentEvents,
} from "./sse-stream.ts";

// These tests ran through the Anthropic client until Milestone 4 increment 5.
// What is no provider's own is tested here, once; each adapter's part of the
// bargain is checked by the contract suite (`contract.test.ts`).

const RECORDING = recording("anthropic/stream-thinking-summarized.sse");

/** One call of the shared code, with a mapping that hands each record on as it is. */
function streamOf(
  fetch: FetchLike,
  observer: WireObserver = silentWireObserver,
  toEvents: (record: SseRecord) => Iterable<SseRecord> = (record) => [record],
): AsyncGenerator<SseRecord> {
  return streamServerSentEvents({
    fetch,
    url: "https://provider.example/v1/stream",
    headers: { "content-type": "application/json" },
    body: '{"say":"hi"}',
    signal: undefined,
    observer,
    toEvents,
    toError: (response, body) =>
      new ApiError({
        status: response.status,
        message: `error ${response.status}`,
        errorType: undefined,
        requestId: undefined,
        body,
      }),
  });
}

/** One complete record. */
const RECORD = 'event: message\ndata: {"text":"né ✓"}\n\n';

describe("streamServerSentEvents: the call", () => {
  test("sends nothing until the first event is asked for", async () => {
    const { fetch, calls } = fakeFetch(() => streamResponse(bodyOf([RECORDING])));

    const events = streamOf(fetch);
    expect(calls).toHaveLength(0);

    await events.next();
    expect(calls).toHaveLength(1);
    await events.return(undefined);
  });
});

describe("streamServerSentEvents: outcomes", () => {
  test("yields the same records, however the body is cut into pieces", async () => {
    const whole = await collect(
      streamOf(fakeFetch(() => streamResponse(bodyOf([RECORDING]))).fetch),
    );

    expect(whole.length).toBeGreaterThan(5);
    for (const size of [1, 7, 64]) {
      const { fetch } = fakeFetch(() => streamResponse(bodyOf(inPieces(RECORDING, size))));

      expect(await collect(streamOf(fetch))).toEqual(whole);
    }
  });

  test("keeps a character whose bytes are split across two pieces", async () => {
    const bytes = new TextEncoder().encode(RECORD);

    for (let cut = 1; cut < bytes.length; cut += 1) {
      const pieces = [bytes.slice(0, cut), bytes.slice(cut)];
      const { fetch } = fakeFetch(() => streamResponse(bodyOf(pieces)));

      const records = await collect(streamOf(fetch));

      expect(records.map((record) => record.data)).toEqual(['{"text":"né ✓"}']);
    }
  });

  test.each([
    [429, true],
    [500, true],
    [502, true],
    [529, true],
    [400, false],
    [401, false],
    [403, false],
    [404, false],
    [413, false],
  ])("marks an error with status %i as worth another try: %p", (status, retryable) => {
    expect(isPassingStatus(status)).toBe(retryable);
  });

  test.each([
    ["3", 3000],
    ["0", 0],
    ["1.5", 1500],
    [" 12 ", 12_000],
    ["Wed, 21 Oct 2026 07:28:00 GMT", undefined],
    ["soon", undefined],
    ["-1", undefined],
    ["", undefined],
  ])("reads a retry-after header of %p as a wait of %p milliseconds", (value, retryAfterMs) => {
    expect(readRetryAfter(value)).toBe(retryAfterMs);
  });

  test("knows of no wait when the response names none", () => {
    expect(readRetryAfter(null)).toBeUndefined();
  });

  test("wraps a failed connection in a NetworkError and lets cancellation through", async () => {
    const cause = new TypeError("fetch failed");
    const abort = new DOMException("The operation was aborted.", "AbortError");
    const failing = fakeFetch(() => Promise.reject(cause));
    const cancelled = fakeFetch(() => Promise.reject(abort));

    const error = await rejection(collect(streamOf(failing.fetch)));

    expect(error).toBeInstanceOf(NetworkError);
    expect((error as NetworkError).cause).toBe(cause);
    expect(await rejection(collect(streamOf(cancelled.fetch)))).toBe(abort);
  });

  test("treats a body that ends in the middle of an event as a network failure", async () => {
    const { fetch } = fakeFetch(() => streamResponse(bodyOf([RECORD + RECORD.slice(0, 20)])));

    const error = await rejection(collect(streamOf(fetch)));

    expect(error).toBeInstanceOf(NetworkError);
    expect(String(error)).toContain("ended in the middle of an event");
  });

  test("yields what arrived when the body ends between records, and leaves the rest to whoever reads them", async () => {
    const { fetch } = fakeFetch(() => streamResponse(bodyOf([RECORD + RECORD])));

    expect(await collect(streamOf(fetch))).toHaveLength(2);
  });

  test("wraps a body that breaks off while being read, keeping the cause", async () => {
    const cause = new TypeError("terminated");
    const { fetch } = fakeFetch(() => streamResponse(bodyOf([RECORD, cause])));

    const error = await rejection(collect(streamOf(fetch)));

    expect(error).toBeInstanceOf(NetworkError);
    expect((error as NetworkError).cause).toBe(cause);
  });

  test("yields nothing for a success response that has no body", async () => {
    const { fetch } = fakeFetch(() => new Response(null, { status: 200 }));

    expect(await collect(streamOf(fetch))).toEqual([]);
  });
});

describe("streamServerSentEvents: reporting to the wire observer", () => {
  test("reports every piece as it was delivered, then the end", async () => {
    const pieces = inPieces(RECORDING, 500);
    const { fetch } = fakeFetch(() => streamResponse(bodyOf(pieces)));
    const { observer, reports } = recordingObserver();

    await collect(streamOf(fetch, observer));

    expect(names(reports)).toEqual(["sent", "started", ...pieces.map(() => "chunk"), "ended"]);
    expect(reports.flatMap((report) => (report.event === "chunk" ? [report.text] : []))).toEqual(
      pieces,
    );
    expect(reports[1]).toMatchObject({
      response: { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } },
    });
  });

  test("pairs every report with its request by passing the same object", async () => {
    const { fetch } = fakeFetch(() => streamResponse(bodyOf(inPieces(RECORDING, 500))));
    const { observer, reports } = recordingObserver();

    await collect(streamOf(fetch, observer));

    expect(reports.length).toBeGreaterThan(3);
    for (const report of reports) {
      expect(report.request).toBe(reports[0]?.request as WireRequest);
    }
  });

  test("reports a piece before the events it completes are handed out", async () => {
    const { fetch } = fakeFetch(() => streamResponse(bodyOf([RECORD])));
    const { observer, reports } = recordingObserver();

    const events = streamOf(fetch, observer);
    await events.next();

    expect(names(reports)).toEqual(["sent", "started", "chunk"]);
    await events.return(undefined);
  });

  test("reports an error response in full, to its end, before the call throws", async () => {
    const { fetch } = fakeFetch(() => new Response("<html>Bad Gateway</html>", { status: 502 }));
    const { observer, reports } = recordingObserver();

    await rejection(collect(streamOf(fetch, observer)));

    expect(names(reports)).toEqual(["sent", "started", "chunk", "ended"]);
    expect(reports[1]).toMatchObject({ response: { status: 502 } });
    expect(reports[2]).toMatchObject({ text: "<html>Bad Gateway</html>" });
  });

  test("reports no chunk for an error response without a body", async () => {
    const { fetch } = fakeFetch(() => new Response(null, { status: 500 }));
    const { observer, reports } = recordingObserver();

    await rejection(collect(streamOf(fetch, observer)));

    expect(names(reports)).toEqual(["sent", "started", "ended"]);
  });

  test("reports an error body that breaks off as a failure after the response started", async () => {
    const cause = new TypeError("terminated");
    const { fetch } = fakeFetch(() => new Response(bodyOf(['{"type":', cause]), { status: 500 }));
    const { observer, reports } = recordingObserver();

    const error = await rejection(collect(streamOf(fetch, observer)));

    expect(names(reports)).toEqual(["sent", "started", "failed"]);
    expect(reports[2]).toMatchObject({ error: cause });
    expect(error).toBeInstanceOf(NetworkError);
    expect((error as NetworkError).cause).toBe(cause);
  });

  test("reports a failed connection, and a cancelled call, so nothing ends off the record", async () => {
    for (const cause of [
      new TypeError("fetch failed"),
      new DOMException("The operation was aborted.", "AbortError"),
    ]) {
      const { fetch } = fakeFetch(() => Promise.reject(cause));
      const { observer, reports } = recordingObserver();

      await rejection(collect(streamOf(fetch, observer)));

      expect(names(reports)).toEqual(["sent", "failed"]);
      expect(reports[1]).toMatchObject({ error: cause });
    }
  });

  test("reports a mid-stream error as the reason reading stopped", async () => {
    const { fetch } = fakeFetch(() => streamResponse(bodyOf([RECORD])));
    const { observer, reports } = recordingObserver();
    const refuse = (): never => {
      throw new Error("the provider reported an error in the stream");
    };

    const error = await rejection(collect(streamOf(fetch, observer, refuse)));

    expect(names(reports)).toEqual(["sent", "started", "chunk", "failed"]);
    expect(reports.at(-1)).toMatchObject({ error });
  });

  test("reports a body cut off mid-event as a failure, never as ended", async () => {
    const { fetch } = fakeFetch(() => streamResponse(bodyOf(["event: content_bl"])));
    const { observer, reports } = recordingObserver();

    await rejection(collect(streamOf(fetch, observer)));

    expect(names(reports)).toEqual(["sent", "started", "chunk", "failed"]);
  });

  test("reports a body that breaks off with the original cause", async () => {
    const cause = new TypeError("terminated");
    const { fetch } = fakeFetch(() => streamResponse(bodyOf([RECORD, cause])));
    const { observer, reports } = recordingObserver();

    await rejection(collect(streamOf(fetch, observer)));

    expect(names(reports)).toEqual(["sent", "started", "chunk", "failed"]);
    expect(reports.at(-1)).toMatchObject({ error: cause });
  });

  test("reports a caller that stops early, and cancels the rest of the body", async () => {
    let cancelled = false;
    const body = bodyOf([RECORD, RECORD], () => {
      cancelled = true;
    });
    const { fetch } = fakeFetch(() => streamResponse(body));
    const { observer, reports } = recordingObserver();

    for await (const _record of streamOf(fetch, observer)) break;

    expect(names(reports)).toEqual(["sent", "started", "chunk", "failed"]);
    expect(reports.at(-1)).toMatchObject({
      error: { message: "the caller stopped reading before the response ended" },
    });
    expect(cancelled).toBe(true);
  });
});
