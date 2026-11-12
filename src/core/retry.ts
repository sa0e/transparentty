/**
 * Whether a failed call is sent again, and how long to wait first.
 *
 * This is the policy and nothing else: a pure function of the failure, the
 * number of the attempt that failed, and chance. The loop that acts on it is
 * in `turn.ts`, and the wait itself is handed in from outside, because the
 * core does not read the clock.
 *
 * What is worth another try is not decided here. A `NetworkError` always is:
 * no response was obtained, so nothing says the same request would fail
 * again. A `SilenceError` is too: a connection that went quiet says nothing
 * about the next one. For an `ApiError` the adapter that built it says, since only it
 * knows its provider's errors.
 */

import { ApiError, NetworkError, SilenceError } from "./errors.ts";

export type RetryPolicy = {
  /** How many times a call is sent at most, the first time included. */
  readonly maxAttempts: number;
  /** The wait before the second attempt. Each later wait is twice the one before it. */
  readonly firstWaitMs: number;
  /**
   * The share of a wait that chance may take off, from 0 to 1. Clients that
   * failed together then do not all come back at the same moment.
   */
  readonly jitter: number;
  /** The longest wait a provider may ask for. A call asked to wait longer is not sent again. */
  readonly longestAskedWaitMs: number;
};

/** Three attempts, as the provider's own SDKs make by default, waiting about one and then two seconds. */
export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: 3,
  firstWaitMs: 1000,
  jitter: 0.25,
  longestAskedWaitMs: 60_000,
};

export type RetryDecision =
  | {
      readonly retry: true;
      readonly waitMs: number;
      /** Who chose the wait: the provider, by asking for it, or this policy, by backing off. */
      readonly waitFrom: "provider" | "backoff";
    }
  | { readonly retry: false };

/**
 * What to do after attempt number `attempt` (counted from 1) failed with `error`.
 * `random` gives a number from 0 up to, not including, 1.
 */
export function decideRetry(
  error: unknown,
  attempt: number,
  policy: RetryPolicy,
  random: () => number,
): RetryDecision {
  const worthIt =
    error instanceof NetworkError ||
    error instanceof SilenceError ||
    (error instanceof ApiError && error.retryable);
  if (!worthIt || attempt >= policy.maxAttempts) return { retry: false };

  const asked = error instanceof ApiError ? error.retryAfterMs : undefined;
  if (asked !== undefined) {
    // The provider knows when it will take the request; coming back sooner only fails again.
    return asked > policy.longestAskedWaitMs
      ? { retry: false }
      : { retry: true, waitMs: asked, waitFrom: "provider" };
  }
  const whole = policy.firstWaitMs * 2 ** (attempt - 1);
  return {
    retry: true,
    waitMs: Math.round(whole * (1 - policy.jitter * random())),
    waitFrom: "backoff",
  };
}
