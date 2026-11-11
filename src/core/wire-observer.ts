/**
 * The transparency port for network traffic.
 *
 * Every adapter that talks to a remote service reports each HTTP exchange to a
 * `WireObserver`: what was sent, and either what came back or why nothing did.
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

/** A response as received, with its complete body. */
export type WireResponse = {
  readonly status: number;
  readonly headers: WireHeaders;
  readonly body: string;
};

/**
 * Receives every HTTP exchange an adapter makes. Each request produces exactly
 * one `requestSent`, followed by exactly one of `responseReceived` or
 * `requestFailed`. The same `WireRequest` object is passed to both calls, so an
 * observer can pair them by identity.
 */
export interface WireObserver {
  /** A request is about to be sent. */
  requestSent(request: WireRequest): void;
  /** A complete response arrived, whatever its status. */
  responseReceived(request: WireRequest, response: WireResponse): void;
  /** No complete response arrived: the connection failed or the call was cancelled. */
  requestFailed(request: WireRequest, error: unknown): void;
}

/** The observer used when nobody is watching: it accepts every report and does nothing. */
export const silentWireObserver: WireObserver = {
  requestSent() {},
  responseReceived() {},
  requestFailed() {},
};

/** What a secret header's value is replaced with before it reaches an observer. */
export const REDACTED = "[redacted]";

const SECRET_HEADERS = new Set([
  "x-api-key",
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
