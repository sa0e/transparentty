import { describe, expect, test } from "bun:test";
import type { EventBody, EventId } from "./agent-event.ts";
import { createEventLog } from "./event-log.ts";
import {
  applyRateLimitEvent,
  limitsOf,
  NO_RATE_LIMITS,
  rateLimitsOf,
  reachedOf,
} from "./rate-limits.ts";

const REQUEST = { method: "POST", url: "https://api.example/v1/messages", headers: {}, body: "" };

/** The headers Anthropic sent with a response of the owner's, as the log recorded them. */
function headers(inputLeft: number): Record<string, string> {
  return {
    "anthropic-ratelimit-requests-limit": "4000",
    "anthropic-ratelimit-requests-remaining": "3998",
    "anthropic-ratelimit-requests-reset": "2026-11-25T00:32:25Z",
    "anthropic-ratelimit-input-tokens-limit": "2000000",
    "anthropic-ratelimit-input-tokens-remaining": String(inputLeft),
    "anthropic-ratelimit-input-tokens-reset": "2026-11-25T00:32:26Z",
    "anthropic-ratelimit-output-tokens-limit": "400000",
    "anthropic-ratelimit-output-tokens-remaining": "400000",
    "anthropic-ratelimit-output-tokens-reset": "2026-11-25T00:32:25Z",
    "content-type": "text/event-stream",
  };
}

const SPEND_CAP = JSON.stringify({
  type: "error",
  error: {
    type: "rate_limit_error",
    message:
      "You have reached your API usage limits: your organization has crossed its monthly API usage threshold, set based on your organization's API tier. You will regain access on 2026-12-01 at 00:00 UTC.",
    details: { error_code: "enforced_spend_limit_reached" },
  },
});

/** A log, and a way to send one request for a model call and read its answer. */
function session() {
  let now = 1_000;
  const log = createEventLog(() => now++);
  const add = (body: EventBody, parent?: EventId) => log.append(body, parent).id;
  const call = (model: string) =>
    add({
      kind: "model_call_started",
      provider: "anthropic",
      model,
      maxTokens: 1,
      settings: {},
      reasoning: "while_unchanged",
    });
  const answer = (
    under: EventId,
    status: number,
    sent: Record<string, string>,
    ...body: string[]
  ) => {
    const request = add({ kind: "wire_request_sent", request: REQUEST }, under);
    add({ kind: "wire_response_started", status, headers: sent }, request);
    for (const text of body) add({ kind: "wire_response_chunk", text }, request);
    add({ kind: "wire_response_ended" }, request);
  };
  const state = () => log.since().reduce(applyRateLimitEvent, NO_RATE_LIMITS);
  return { add, call, answer, state };
}

describe("rateLimitsOf", () => {
  test("keeps each model's newest limits, the newest response first", () => {
    const { call, answer, state } = session();
    answer(call("claude-opus-5-5"), 200, headers(1_990_000));
    answer(call("claude-haiku-5-5"), 200, headers(2_000_000));
    answer(call("claude-opus-5-5"), 200, headers(1_995_000));

    const limits = rateLimitsOf(state());
    expect(limits.map(({ model }) => model)).toEqual(["claude-opus-5-5", "claude-haiku-5-5"]);
    expect(limits[0]?.limits["input-tokens"]).toEqual({
      limit: 2_000_000,
      remaining: 1_995_000,
      reset: "2026-11-25T00:32:26Z",
    });
    expect(limits[0]?.limits.tokens).toBeUndefined();
  });

  test("takes nothing from a response without the headers, or a request no model call made", () => {
    const { add, call, answer, state } = session();
    answer(call("gemini-3.8-flash"), 200, { "content-type": "text/event-stream" });
    answer(add({ kind: "conversation_started" }), 200, headers(5));

    expect(rateLimitsOf(state())).toEqual([]);
  });
});

describe("a spend limit reached", () => {
  test("is read from a refusal's body, in pieces, and cleared by the next answered request", () => {
    const { call, answer, state } = session();
    answer(call("claude-opus-5-5"), 429, {}, SPEND_CAP.slice(0, 40), SPEND_CAP.slice(40));

    expect(state().reached).toMatchObject({ kind: "spend_cap", until: "2026-12-01 00:00 UTC" });
    answer(call("claude-opus-5-5"), 200, headers(1_000));
    expect(state().reached).toBeUndefined();
  });

  test("tells the user's own limit from the tier's cap, and an ordinary refusal from either", () => {
    const own = JSON.stringify({
      type: "error",
      error: {
        type: "invalid_request_error",
        message:
          "You have reached your specified API usage limits. You will regain access on 2026-12-01 at 00:00 UTC.",
      },
    });
    const busy = JSON.stringify({
      type: "error",
      error: { type: "rate_limit_error", message: "Too many requests" },
    });

    expect(reachedOf(own, 5)).toMatchObject({
      kind: "own_limit",
      at: 5,
      until: "2026-12-01 00:00 UTC",
    });
    expect(reachedOf(busy, 5)).toBeUndefined();
    expect(reachedOf("<html>Bad gateway</html>", 5)).toBeUndefined();
  });
});

describe("limitsOf", () => {
  test("leaves out a limit with a part missing or not a count", () => {
    expect(
      limitsOf({
        "anthropic-ratelimit-requests-limit": "50",
        "anthropic-ratelimit-requests-remaining": "lots",
        "anthropic-ratelimit-requests-reset": "2026-11-25T00:00:00Z",
        "anthropic-ratelimit-tokens-limit": "10",
      }),
    ).toEqual({});
  });
});
