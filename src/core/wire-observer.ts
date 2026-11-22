/**
 * The transparency port for network traffic.
 *
 * Every adapter that talks to a remote service reports each HTTP exchange to a
 * `WireObserver`: what was sent, what came back piece by piece, and how it ended.
 * What an observer does with that (print it, log it, ignore it) is not the
 * adapter's concern.
 *
 * Adapters always hold an observer. When the caller supplies none they use
 * `silentWireObserver`, so reporting code never has to check for absence.
 */

export type WireHeaders = Readonly<Record<string, string>>;

/** A request as sent. Credentials in `headers` are already redacted. */
export type WireRequest = {
  readonly method: string;
  readonly url: string;
  readonly headers: WireHeaders;
  readonly body: string;
};

/** What is known when a response begins: everything except its body. */
export type WireResponseStart = {
  readonly status: number;
  readonly headers: WireHeaders;
};

/**
 * Receives every HTTP exchange an adapter makes, as it happens:
 *
 *     requestSent → responseStarted → responseChunk* → responseEnded
 *
 * with `requestFailed` possible at any point after `requestSent`, in place of
 * whatever would have followed. Every request therefore ends with exactly one
 * of `responseEnded` or `requestFailed`. A buffered response and a streamed
 * one are reported the same way; they differ only in how many chunks arrive.
 *
 * The same `WireRequest` object is passed to every call about one exchange, so
 * an observer can pair them by identity.
 */
export interface WireObserver {
  /** A request is about to be sent. */
  requestSent(request: WireRequest): void;
  /** The status and headers arrived, whatever the status. The body has not. */
  responseStarted(request: WireRequest, response: WireResponseStart): void;
  /**
   * The next piece of the body, in order. `text` is what `fetch` delivered
   * after content decoding and UTF-8 decoding, and is never empty: a response
   * without a body produces no chunk. Where one chunk ends and the next begins
   * says nothing about network packets.
   */
  responseChunk(request: WireRequest, text: string): void;
  /** The body is complete. */
  responseEnded(request: WireRequest): void;
  /**
   * The exchange did not complete: the connection failed, the body broke off,
   * or the call was cancelled. Chunks already reported remain valid.
   */
  requestFailed(request: WireRequest, error: unknown): void;
}

/** The observer used when nobody is watching: it accepts every report and does nothing. */
export const silentWireObserver: WireObserver = {
  requestSent() {},
  responseStarted() {},
  responseChunk() {},
  responseEnded() {},
  requestFailed() {},
};

/** What a secret header's value is replaced with before it reaches an observer. */
export const REDACTED = "[redacted]";

const SECRET_HEADERS = new Set([
  "x-api-key",
  // Google's key for the Gemini API (ADR-0052).
  "x-goog-api-key",
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
]);

/**
 * Copies headers for reporting, replacing the value of any credential-bearing
 * header. Adapters must pass headers through this before handing them to an
 * observer; it is the single place that decides what counts as a secret.
 */
export function redactHeaders(headers: Iterable<readonly [string, string]>): WireHeaders {
  const safe: Record<string, string> = {};
  for (const [name, value] of headers) {
    safe[name] = SECRET_HEADERS.has(name.toLowerCase()) ? REDACTED : value;
  }
  return safe;
}
