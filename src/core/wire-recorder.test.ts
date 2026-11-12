import { describe, expect, test } from "bun:test";
import { NetworkError } from "./errors.ts";
import { createEventLog } from "./event-log.ts";
import type { WireRequest } from "./wire-observer.ts";
import { createWireRecorder } from "./wire-recorder.ts";

function requestTo(url: string): WireRequest {
  return { method: "POST", url, headers: { "x-api-key": "[redacted]" }, body: '{"stream":true}' };
}

function setup() {
  const log = createEventLog(() => 0);
  return { log, recorder: createWireRecorder(log) };
}

describe("createWireRecorder", () => {
  test("records an exchange as a request and, under it, everything reported about it", () => {
    const { log, recorder } = setup();
    const request = requestTo("https://example.test/v1/messages");

    recorder.requestSent(request);
    recorder.responseStarted(request, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
    recorder.responseChunk(request, "event: ping\n");
    recorder.responseChunk(request, "data: {}\n\n");
    recorder.responseEnded(request);

    expect(log.since()).toStrictEqual([
      { id: 1, time: 0, kind: "wire_request_sent", request },
      {
        id: 2,
        time: 0,
        parent: 1,
        kind: "wire_response_started",
        status: 200,
        headers: { "content-type": "text/event-stream" },
      },
      { id: 3, time: 0, parent: 1, kind: "wire_response_chunk", text: "event: ping\n" },
      { id: 4, time: 0, parent: 1, kind: "wire_response_chunk", text: "data: {}\n\n" },
      { id: 5, time: 0, parent: 1, kind: "wire_response_ended" },
    ]);
  });

  test("records a request under the event it was made for, and the rest under the request", () => {
    const log = createEventLog(() => 0);
    const call = log.append({ kind: "prompt_submitted", text: "hi", source: "client" }).id;
    const recorder = createWireRecorder(log, undefined, call);
    const request = requestTo("https://example.test/v1/messages");

    recorder.requestSent(request);
    recorder.responseEnded(request);

    expect(log.since().map((event) => [event.kind, event.parent])).toEqual([
      ["prompt_submitted", undefined],
      ["wire_request_sent", call],
      ["wire_response_ended", 2],
    ]);
  });

  test("keeps the request exactly as it was sent", () => {
    const { log, recorder } = setup();
    const request = requestTo("https://example.test/v1/messages");

    recorder.requestSent(request);

    expect(log.since()[0]).toMatchObject({ request: { body: '{"stream":true}', method: "POST" } });
  });

  test("records a failure as a description, under its request", () => {
    const { log, recorder } = setup();
    const request = requestTo("https://example.test/v1/messages");

    recorder.requestSent(request);
    recorder.requestFailed(
      request,
      new NetworkError("Could not reach the server", new Error("reset")),
    );

    expect(log.since()[1]).toStrictEqual({
      id: 2,
      time: 0,
      parent: 1,
      kind: "wire_request_failed",
      error: {
        name: "NetworkError",
        message: "Could not reach the server",
        cause: { name: "Error", message: "reset" },
      },
    });
  });

  test("keeps two exchanges apart when their reports interleave", () => {
    const { log, recorder } = setup();
    const first = requestTo("https://example.test/first");
    const second = requestTo("https://example.test/second");

    recorder.requestSent(first);
    recorder.requestSent(second);
    recorder.responseChunk(second, "for the second");
    recorder.responseChunk(first, "for the first");

    expect(log.since(2).map((event) => event.parent)).toEqual([2, 1]);
  });

  test("tells two equal-looking requests apart, because they are two objects", () => {
    const { log, recorder } = setup();
    const first = requestTo("https://example.test/same");
    const second = requestTo("https://example.test/same");

    recorder.requestSent(first);
    recorder.requestSent(second);
    recorder.responseEnded(second);

    expect(log.since()[2]?.parent).toBe(2);
  });

  test("records the request first when a report arrives about one that was never announced", () => {
    const { log, recorder } = setup();
    const request = requestTo("https://example.test/v1/messages");

    recorder.responseChunk(request, "unexpected");

    expect(log.since().map((event) => [event.kind, event.parent])).toEqual([
      ["wire_request_sent", undefined],
      ["wire_response_chunk", 1],
    ]);
  });

  test("produces events that are unchanged by a trip through JSON", () => {
    const { log, recorder } = setup();
    const request = requestTo("https://example.test/v1/messages");

    recorder.requestSent(request);
    recorder.responseStarted(request, { status: 529, headers: {} });
    recorder.responseChunk(request, "{}");
    recorder.requestFailed(request, new DOMException("timed out", "TimeoutError"));

    expect(JSON.parse(JSON.stringify(log.since()))).toStrictEqual(log.since());
  });

  describe("with a reader", () => {
    const outline = {
      settings: [{ name: "stream", value: "true" }],
      items: [{ role: "user", kind: "text", text: "hi" }],
    } as const;

    test("records what each request held right after the request, and under it", () => {
      const log = createEventLog(() => 0);
      const seen: WireRequest[] = [];
      const recorder = createWireRecorder(log, (request) => {
        seen.push(request);
        return outline;
      });
      const request = requestTo("https://example.test/v1/messages");

      recorder.requestSent(request);
      recorder.responseEnded(request);

      expect(seen).toEqual([request]);
      expect(log.since()).toStrictEqual([
        { id: 1, time: 0, kind: "wire_request_sent", request },
        { id: 2, time: 0, parent: 1, kind: "context_sent", ...outline },
        { id: 3, time: 0, parent: 1, kind: "wire_response_ended" },
      ]);
    });

    test("records why a reader failed, and still records the request and what follows", () => {
      const log = createEventLog(() => 0);
      const recorder = createWireRecorder(log, () => {
        throw new Error("cannot read this");
      });
      const request = requestTo("https://example.test/v1/messages");

      expect(() => recorder.requestSent(request)).not.toThrow();
      recorder.responseEnded(request);

      expect(log.since().slice(1)).toStrictEqual([
        {
          id: 2,
          time: 0,
          parent: 1,
          kind: "context_sent",
          settings: [],
          items: [],
          unread: "cannot read this",
        },
        { id: 3, time: 0, parent: 1, kind: "wire_response_ended" },
      ]);
    });
  });
});
