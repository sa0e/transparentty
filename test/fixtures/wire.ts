/**
 * Stand-ins for the network and for the wire observer, shared by the tests of
 * the shared stream code, of each client and of the contract suite. Moved out
 * of the Anthropic client's tests in Milestone 4 increment 5.
 */

import { readFileSync } from "node:fs";
import type { WireObserver, WireRequest, WireResponseStart } from "../../src/core/wire-observer.ts";
import type { FetchLike } from "../../src/providers/sse-stream.ts";

/** A recording in this folder, as text: `recording("anthropic/stream-thinking-summarized.sse")`. */
export function recording(path: string): string {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

export type RecordedCall = { url: string; init: RequestInit };

/** A fetch stand-in that records what it was asked and answers with a canned result. */
export function fakeFetch(respond: (init: RequestInit) => Response | Promise<Response>) {
  const calls: RecordedCall[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return respond(init);
  };
  return { fetch, calls };
}

export function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    ...init,
  });
}

/**
 * A response body delivered one piece per read, cut wherever the test says.
 * An `Error` among the pieces breaks the body off at that point.
 */
export function bodyOf(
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

export function streamResponse(body: ReadableStream<Uint8Array>): Response {
  return new Response(body, { headers: { "content-type": "text/event-stream; charset=utf-8" } });
}

/** Cuts text into pieces of `size` characters. */
export function inPieces(text: string, size: number): string[] {
  const pieces: string[] = [];
  for (let at = 0; at < text.length; at += size) pieces.push(text.slice(at, at + size));
  return pieces;
}

export async function collect<T>(items: AsyncIterable<T>): Promise<T[]> {
  const collected: T[] = [];
  for await (const item of items) collected.push(item);
  return collected;
}

/** Awaits a promise that is expected to reject and returns what it rejected with. */
export async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the promise to reject");
}

export type Report =
  | { event: "sent"; request: WireRequest }
  | { event: "started"; request: WireRequest; response: WireResponseStart }
  | { event: "chunk"; request: WireRequest; text: string }
  | { event: "ended"; request: WireRequest }
  | { event: "failed"; request: WireRequest; error: unknown };

/** An observer that keeps every report it is given, in order. */
export function recordingObserver() {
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

/** The reports as event names, the way most tests compare them. */
export function names(reports: readonly Report[]): string[] {
  return reports.map((report) => report.event);
}
