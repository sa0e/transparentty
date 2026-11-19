/**
 * The part of a provider's client that is no provider's own: send a request,
 * read the response as server-sent events, and report every step of the
 * exchange to the wire observer (ADR-0022, Milestone 4 increment 3).
 *
 * A provider's adapter brings what is its own: the URL, the headers, the
 * body, how one record of the stream becomes events, and how an error
 * response becomes an `ApiError`. The record mapping is asked for per call,
 * so an adapter whose provider leaves things implicit can hand in a fold with
 * a state of its own for that call alone.
 */

import { type ApiError, NetworkError } from "../core/errors.ts";
import { createSseParser, type SseRecord } from "../core/sse.ts";
import { redactHeaders, type WireObserver, type WireRequest } from "../core/wire-observer.ts";
import { sentHeaders } from "./sent-headers.ts";

/** The part of the global `fetch` a client uses; injected so tests need no network. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** One streamed call, as an adapter describes it. */
export type SseCall<Event> = {
  readonly fetch: FetchLike;
  readonly url: string;
  /** Sent with those the runtime would add (`sentHeaders`), and reported so, redacted. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly signal: AbortSignal | undefined;
  readonly observer: WireObserver;
  /** The events one record of the stream stands for. May throw, which ends the call. */
  readonly toEvents: (record: SseRecord) => Iterable<Event>;
  /** The error to throw for a response with an error status, given its whole body. */
  readonly toError: (response: Response, bodyText: string) => ApiError;
};

/**
 * Sends one POST and yields the events of its streamed response as they
 * arrive. Nothing is sent until the first event is asked for, and every
 * failure is thrown from the iteration.
 *
 * A stream cut off between two records is not detected here: the events
 * simply stop. Whoever assembles them finds that out.
 *
 * @throws {NetworkError} if the connection failed, or the body ended in the middle of a record.
 * @throws {ApiError} from `toError`, if the response had an error status.
 * @throws whatever `toEvents` throws for a record.
 */
export async function* streamServerSentEvents<Event>(call: SseCall<Event>): AsyncGenerator<Event> {
  const { observer, toEvents } = call;
  const { sent, response } = await open(call);
  if (!response.ok) throw call.toError(response, await readWhole(sent, response, observer));

  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  const parser = createSseParser();
  /** Whether the observer has been told how this exchange ended. */
  let closed = false;
  /** True only while waiting for the next piece of the body. */
  let reading = false;
  try {
    for (;;) {
      reading = true;
      const { done, value } = reader === undefined ? NO_BODY : await reader.read();
      reading = false;

      // The decoder keeps the bytes of a character split across two pieces.
      const text = decoder.decode(value, { stream: !done });
      if (text !== "") {
        observer.responseChunk(sent, text);
        for (const record of parser.push(text)) yield* toEvents(record);
      }
      if (done) break;
    }
    if (parser.hasUnfinishedRecord()) {
      throw new NetworkError(`Stream from ${sent.url} ended in the middle of an event`, undefined);
    }
    closed = true;
    observer.responseEnded(sent);
  } catch (error) {
    closed = true;
    observer.requestFailed(sent, error);
    throw reading ? toNetworkFailure(sent.url, error) : error;
  } finally {
    // Reached with `closed` still false when the caller stops iterating early.
    if (!closed) observer.requestFailed(sent, new Error(ABANDONED));
    await reader?.cancel().catch(() => {});
  }
}

/** A plain `GET` whose answer is read whole, as an adapter describes it: a list of models, say. */
export type WholeCall = {
  readonly fetch: FetchLike;
  readonly url: string;
  /** Sent with those the runtime would add (`sentHeaders`), and reported so, redacted. */
  readonly headers: Readonly<Record<string, string>>;
  readonly signal: AbortSignal | undefined;
  readonly observer: WireObserver;
  /** The error to throw for a response with an error status, given its whole body. */
  readonly toError: (response: Response, bodyText: string) => ApiError;
};

/**
 * Sends a `GET` and reads its answer whole, reporting the exchange to the
 * observer the way a streamed call is reported: one chunk, then the end.
 *
 * @throws {NetworkError} if the connection failed or the body broke off.
 * @throws {ApiError} from `toError`, if the response had an error status.
 */
export async function getWhole(call: WholeCall): Promise<string> {
  const { url, signal, observer } = call;
  const headers = sentHeaders(url, call.headers, undefined);
  const sent: WireRequest = { method: "GET", url, headers: redactHeaders(headers), body: "" };
  observer.requestSent(sent);
  const response = await attempt(sent, observer, () =>
    call.fetch(url, {
      method: "GET",
      headers: Object.fromEntries(headers),
      signal: signal ?? null,
    }),
  );
  observer.responseStarted(sent, {
    status: response.status,
    headers: redactHeaders(response.headers),
  });
  const bodyText = await readWhole(sent, response, observer);
  if (!response.ok) throw call.toError(response, bodyText);
  return bodyText;
}

/**
 * Whether an error status may pass if the same request is sent again. A limit
 * that was hit and a fault on the provider's side may pass. Any other 4xx says
 * the request itself is wrong, and it would be wrong again.
 */
export function isPassingStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/**
 * The wait a `retry-after` header asks for, in milliseconds. It is given in
 * seconds. The header's other form, a date, is not read: it would need the
 * clock, and the providers so far do not send it.
 */
export function readRetryAfter(value: string | null): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) : undefined;
}

/** The body as JSON, or `undefined` when it is not JSON. */
export function jsonOrUndefined(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Sends the request and waits for the response to start, reporting both. */
async function open<Event>(
  call: SseCall<Event>,
): Promise<{ sent: WireRequest; response: Response }> {
  const { url, body, signal, observer } = call;
  const headers = sentHeaders(url, call.headers, body);
  const sent: WireRequest = { method: "POST", url, headers: redactHeaders(headers), body };
  observer.requestSent(sent);

  const response = await attempt(sent, observer, () =>
    call.fetch(url, {
      method: "POST",
      headers: Object.fromEntries(headers),
      body,
      signal: signal ?? null,
    }),
  );
  observer.responseStarted(sent, {
    status: response.status,
    headers: redactHeaders(response.headers),
  });
  return { sent, response };
}

/** Reads a body in one piece, reporting it as a single chunk and then the end. */
async function readWhole(
  sent: WireRequest,
  response: Response,
  observer: WireObserver,
): Promise<string> {
  const bodyText = await attempt(sent, observer, () => response.text());
  if (bodyText !== "") observer.responseChunk(sent, bodyText);
  observer.responseEnded(sent);
  return bodyText;
}

/**
 * Runs one step of an exchange that waits on the network. If the step fails,
 * the failure is reported to the observer before it reaches the caller, so
 * the exchange never ends off the record.
 */
async function attempt<T>(
  sent: WireRequest,
  observer: WireObserver,
  step: () => Promise<T>,
): Promise<T> {
  try {
    return await step();
  } catch (error) {
    observer.requestFailed(sent, error);
    throw toNetworkFailure(sent.url, error);
  }
}

/** What reading yields for a response that has no body at all. */
const NO_BODY = { done: true, value: undefined } as const;

/** What the observer is told when the caller stops reading a stream before its end. */
export const ABANDONED = "the caller stopped reading before the response ended";

/** What to throw for a failure of the network: cancellation untouched, anything else wrapped. */
function toNetworkFailure(url: string, error: unknown): unknown {
  if (isAbortError(error)) return error;
  return new NetworkError(
    `Request to ${url} failed before a complete response was received`,
    error,
  );
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}
