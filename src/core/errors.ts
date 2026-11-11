/**
 * Failures of a call to a model provider, in provider-neutral terms.
 *
 * The distinction that matters to callers is *where* the call failed:
 *
 *  - `NetworkError`: no HTTP response was obtained at all.
 *  - `ApiError`:     the provider answered with an error status.
 *
 * A response that arrives with a success status but the wrong shape is the
 * adapter's own error (see each adapter's `MalformedResponseError`).
 * Cancellation is not an error of either kind: an aborted call rejects with
 * the runtime's own `AbortError`, untouched.
 */

/** The provider answered, and the answer was an HTTP error. */
export class ApiError extends Error {
  override readonly name = "ApiError";
  readonly status: number;
  /** The provider's machine-readable error type, e.g. `rate_limit_error`, when it sent one. */
  readonly errorType: string | undefined;
  /** The provider's ID for this request, for support and log correlation. */
  readonly requestId: string | undefined;
  /** The raw response body, kept so the failure can be inspected in full. */
  readonly body: string;

  constructor(init: {
    status: number;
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

/** No usable HTTP response: DNS failure, refused or reset connection, broken body. */
export class NetworkError extends Error {
  override readonly name = "NetworkError";

  constructor(message: string, cause: unknown) {
    super(message, { cause });
  }
}
