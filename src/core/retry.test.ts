import { describe, expect, test } from "bun:test";
import { ApiError, NetworkError, SilenceError, StreamProtocolError } from "./errors.ts";
import { DEFAULT_RETRY_POLICY, decideRetry, type RetryPolicy } from "./retry.ts";

const POLICY: RetryPolicy = {
  maxAttempts: 4,
  firstWaitMs: 1000,
  jitter: 0.25,
  longestAskedWaitMs: 60_000,
};
const NO_CHANCE = () => 0;

function apiError(init: { retryable?: boolean; retryAfterMs?: number } = {}): ApiError {
  return new ApiError({
    status: 529,
    message: "Overloaded",
    errorType: "overloaded_error",
    requestId: undefined,
    body: "",
    ...init,
  });
}
const NETWORK = new NetworkError("refused", undefined);

describe("decideRetry", () => {
  test("tries again after a failure of the network, whatever was behind it", () => {
    expect(decideRetry(NETWORK, 1, POLICY, NO_CHANCE)).toEqual({
      retry: true,
      waitMs: 1000,
      waitFrom: "backoff",
    });
  });

  test("tries again after a call that was ended for silence", () => {
    expect(decideRetry(new SilenceError(60_000), 1, POLICY, NO_CHANCE)).toMatchObject({
      retry: true,
      waitFrom: "backoff",
    });
  });

  test("tries again after an error the adapter marked as worth it, and not after one it did not", () => {
    expect(decideRetry(apiError({ retryable: true }), 1, POLICY, NO_CHANCE)).toMatchObject({
      retry: true,
    });
    expect(decideRetry(apiError({ retryable: false }), 1, POLICY, NO_CHANCE)).toEqual({
      retry: false,
    });
    expect(decideRetry(apiError(), 1, POLICY, NO_CHANCE)).toEqual({ retry: false });
  });

  test.each([
    ["a stream that cannot form a reply", new StreamProtocolError("no start")],
    ["a bug", new TypeError("undefined is not a function")],
    ["a cancelled call", new DOMException("The operation was aborted.", "AbortError")],
    ["something thrown that is not an error", "oops"],
  ])("does not try again after %s", (_what, error) => {
    expect(decideRetry(error, 1, POLICY, NO_CHANCE)).toEqual({ retry: false });
  });

  test("doubles the wait with each attempt that failed", () => {
    const waits = [1, 2, 3].map((attempt) => decideRetry(NETWORK, attempt, POLICY, NO_CHANCE));

    expect(waits.map((decision) => decision.retry && decision.waitMs)).toEqual([1000, 2000, 4000]);
  });

  test("stops once the attempts are spent", () => {
    expect(decideRetry(NETWORK, 3, POLICY, NO_CHANCE)).toMatchObject({ retry: true });
    expect(decideRetry(NETWORK, 4, POLICY, NO_CHANCE)).toEqual({ retry: false });
    expect(decideRetry(NETWORK, 5, POLICY, NO_CHANCE)).toEqual({ retry: false });
  });

  test("lets chance take up to the jitter's share off a wait, and never adds to it", () => {
    const shortest = decideRetry(NETWORK, 2, POLICY, () => 0.999999);
    const middle = decideRetry(NETWORK, 2, POLICY, () => 0.5);

    expect(shortest).toMatchObject({ waitMs: 1500 });
    expect(middle).toMatchObject({ waitMs: 1750 });
  });

  test("waits as long as the provider asked, exactly, in place of its own wait", () => {
    const asked = apiError({ retryable: true, retryAfterMs: 3000 });

    expect(decideRetry(asked, 2, POLICY, () => 0.9)).toEqual({
      retry: true,
      waitMs: 3000,
      waitFrom: "provider",
    });
  });

  test("does not try again when the provider asked for a longer wait than the policy allows", () => {
    const atTheLimit = apiError({ retryable: true, retryAfterMs: 60_000 });
    const beyond = apiError({ retryable: true, retryAfterMs: 60_001 });

    expect(decideRetry(atTheLimit, 1, POLICY, NO_CHANCE)).toMatchObject({ retry: true });
    expect(decideRetry(beyond, 1, POLICY, NO_CHANCE)).toEqual({ retry: false });
  });

  test("ignores a wait the provider asked for on an error that is not worth another try", () => {
    expect(decideRetry(apiError({ retryAfterMs: 1000 }), 1, POLICY, NO_CHANCE)).toEqual({
      retry: false,
    });
  });
});

describe("DEFAULT_RETRY_POLICY", () => {
  test("makes three attempts, waiting about one second and then two", () => {
    const waits = [1, 2, 3].map((attempt) =>
      decideRetry(NETWORK, attempt, DEFAULT_RETRY_POLICY, NO_CHANCE),
    );

    expect(waits).toEqual([
      { retry: true, waitMs: 1000, waitFrom: "backoff" },
      { retry: true, waitMs: 2000, waitFrom: "backoff" },
      { retry: false },
    ]);
  });
});
