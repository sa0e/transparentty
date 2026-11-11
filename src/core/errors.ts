/**
 * Failures of a call to a model provider, in provider-neutral terms.
 *
 * The distinction that matters to callers is *where* the call failed:
 *
 *  - `NetworkError`: no HTTP response was obtained at all.
 *  - `ApiError`:     the provider answered, and the answer was an error.
 *
 * A response that arrives with a success status but the wrong shape is the
 * adapter's own error (see each adapter's `MalformedResponseError`). A stream
 * whose events are each well-formed but cannot be assembled into a reply is a
 * `StreamProtocolError`.
 * Cancellation is not an error of either kind: an aborted call rejects with
 * the runtime's own `AbortError`, untouched.
 */

/** The provider answered, and the answer was an error. */
export class ApiError extends Error {
  override readonly name = "ApiError";
  /**
   * The HTTP status of the error response. `undefined` when the provider
   * reported the error inside a stream that had already started with a success
   * status; `errorType` then says what went wrong.
   */
  readonly status: number | undefined;
  /** The provider's machine-readable error type, e.g. `rate_limit_error`, when it sent one. */
  readonly errorType: string | undefined;
  /** The provider's ID for this request, for support and log correlation. */
  readonly requestId: string | undefined;
  /** The raw response body, kept so the failure can be inspected in full. */
  readonly body: string;

  constructor(init: {
    status: number | undefined;
    message: string;
    errorType: string | undefined;
    requestId: string | undefined;
    body: string;
  }) {
    super(init.message);
    this.status = init.status;
    this.errorType = init.errorType;
    this.requestId = init.requestId;
    this.body = init.body;
  }
}

/**
 * The stream's events arrived in an order that cannot form a reply: a delta
 * for a block that was never started, a reply that ends before it began.
 * Provider output is untrusted, so this is reported rather than guessed around.
 */
export class StreamProtocolError extends Error {
  override readonly name = "StreamProtocolError";

  constructor(detail: string) {
    super(`Stream protocol violation: ${detail}`);
  }
}

/** No usable HTTP response: DNS failure, refused or reset connection, broken body. */
export class NetworkError extends Error {
  override readonly name = "NetworkError";

  constructor(message: string, cause: unknown) {
    super(message, { cause });
  }
}
