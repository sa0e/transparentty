import { describe, expect, test } from "bun:test";
import type { UsageReport } from "../core/agent-event.ts";
import { type CostTotals, NO_COSTS } from "../core/totals.ts";
import {
  formatFailure,
  formatPromptSuggested,
  formatQuestionAsked,
  formatReliefApplied,
  formatReliefFailed,
  formatReliefStarted,
  formatRetry,
  formatSessionTitled,
  formatStopReason,
  formatTotals,
  formatUnrecognizedBlock,
  formatUnrecognizedEvents,
  formatUsage,
  formatWindowReached,
} from "./reply-notes.ts";

const FULL_USAGE: UsageReport = {
  inputTokens: 15,
  outputTokens: 26,
  thinkingTokens: 13,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

describe("formatUsage", () => {
  test("states input, output, the thinking share, and cache activity", () => {
    expect(formatUsage(FULL_USAGE)).toBe(
      "[tokens] 15 in · 26 out (13 thinking) · cache: 0 read, 0 written\n",
    );
  });

  test("says the provider counted nothing when it reported no count, and marks one it left out", () => {
    expect(formatUsage({})).toBe("[tokens] not counted by the provider\n");
    expect(formatUsage({ outputTokens: 26 })).toBe("[tokens] ? in · 26 out\n");
  });

  test("leaves out what the provider did not report instead of printing zeros", () => {
    const usage: UsageReport = { inputTokens: 15, outputTokens: 26 };

    expect(formatUsage(usage)).toBe("[tokens] 15 in · 26 out\n");
  });

  test("marks a single unreported cache count as n/a", () => {
    const usage: UsageReport = { inputTokens: 15, outputTokens: 26, cacheReadTokens: 120 };

    expect(formatUsage(usage)).toContain("cache: 120 read, n/a written");
  });
});

describe("formatUnrecognizedBlock", () => {
  test("names the block type and points at the wire view", () => {
    expect(formatUnrecognizedBlock("server_tool_use")).toBe(
      '[unrecognized content block "server_tool_use": run with --wire to see it]\n',
    );
  });
});

describe("formatUnrecognizedEvents", () => {
  test("names the event type, and the count when there was more than one", () => {
    expect(formatUnrecognizedEvents("citations_delta", 1)).toBe(
      '[unrecognized stream event "citations_delta": run with --wire to see it]\n',
    );
    expect(formatUnrecognizedEvents("citations_delta", 3)).toBe(
      '[unrecognized stream event "citations_delta" ×3: run with --wire to see it]\n',
    );
  });
});

describe("formatStopReason", () => {
  test("names the reason in the provider's own word", () => {
    expect(formatStopReason("max_tokens")).toBe("[the model stopped with reason: max_tokens]\n");
  });
});

describe("formatWindowReached", () => {
  test("says the reply reached the model's window, in the provider's word too (ADR-0044)", () => {
    expect(formatWindowReached("model_context_window_exceeded")).toBe(
      "[the reply reached the model's window: model_context_window_exceeded]\n",
    );
  });
});

describe("the relief lines (ADR-0044)", () => {
  const started = {
    kind: "relief_started",
    id: 9,
    time: 0,
    conversation: 1,
    reason: "ceiling",
    shape: "round",
    held: 4600,
    window: 8448,
    ceiling: 4224,
    through: 5,
    provider: "openai-compatible",
    model: "qwen",
    prompt: "relief",
    text: "Summarize.",
  } as const;

  test("say why relief was asked for, what came of it, and why it gave nothing", () => {
    expect(formatReliefStarted(started)).toBe(
      "[relief: the context is about 4600 of the window's 8448 tokens, past its ceiling of 4224; asking openai-compatible · qwen for a summary with relief.md]\n",
    );
    expect(formatReliefStarted({ ...started, reason: "refused" })).toContain(
      "the request was refused as longer than the window's 8448 tokens",
    );
    expect(formatReliefApplied("The summary.")).toBe(
      "[relief: the summary, 12 characters, now stands in for the turn so far]\n",
    );
    expect(formatReliefFailed({ kind: "relief_failed", id: 10, time: 0, why: "not_shorter" })).toBe(
      "[relief: no summary put in place; the summary was no shorter than what it would replace]\n",
    );
  });
});

describe("formatFailure", () => {
  test("says first when the request was longer than the model's window (ADR-0044)", () => {
    const error = {
      name: "ApiError",
      message: "Anthropic API error 400: prompt is too long",
      window: true as const,
    };
    expect(formatFailure(error)).toBe(
      "[longer than the model's window] Anthropic API error 400: prompt is too long\n",
    );
  });

  test("prints the message alone when there is no cause", () => {
    expect(formatFailure({ name: "ApiError", message: "Anthropic API error 400: bad" })).toBe(
      "Anthropic API error 400: bad\n",
    );
  });

  test("adds the direct cause, and only that one", () => {
    const error = {
      name: "NetworkError",
      message: "Request failed",
      cause: {
        name: "TypeError",
        message: "fetch failed",
        cause: { name: "Error", message: "deeper" },
      },
    };

    expect(formatFailure(error)).toBe("Request failed (TypeError: fetch failed)\n");
  });

  test("adds the wait the provider asked for", () => {
    const error = {
      name: "ApiError",
      message: "Anthropic API error 429: slow down",
      retryAfterMs: 600_000,
    };

    expect(formatFailure(error)).toBe(
      "Anthropic API error 429: slow down The provider asked to wait 600.0 s.\n",
    );
  });
});

describe("formatRetry", () => {
  const retry = {
    kind: "retry_scheduled",
    id: 4,
    time: 0,
    attempt: 2,
    maxAttempts: 3,
    waitMs: 880,
    waitFrom: "backoff",
    error: {
      name: "NetworkError",
      message: "Request failed",
      cause: { name: "Error", message: "refused" },
    },
  } as const;

  test("says which attempt failed and why, and when the next one starts", () => {
    expect(formatRetry(retry)).toBe(
      "[attempt 1 failed: Request failed (Error: refused)]\n" +
        "[trying again in 0.9 s: attempt 2 of 3]\n",
    );
  });

  test("says so when the provider chose the wait", () => {
    const asked = {
      ...retry,
      attempt: 3,
      waitMs: 3000,
      waitFrom: "provider",
      error: {
        name: "ApiError",
        message: "Anthropic API error 429: slow down",
        retryAfterMs: 3000,
      },
    } as const;

    expect(formatRetry(asked)).toBe(
      "[attempt 2 failed: Anthropic API error 429: slow down]\n" +
        "[trying again in 3.0 s, as the provider asked: attempt 3 of 3]\n",
    );
  });
});

describe("formatTotals", () => {
  test("says a conversation's requests and what its input cost the cache, in tokens alone", () => {
    const totals = {
      requests: 3,
      uncounted: 1,
      sent: 12,
      read: 4696,
      written: 2382,
      writtenHour: 2359,
      generated: 30,
    };
    expect(formatTotals(13, totals)).toBe(
      "[conversation 13 so far: 3 requests · 12 sent at full price · 4696 read from the cache · 2382 written to it (2359 for an hour) · 30 generated · 1 not counted]\n",
    );
    expect(formatTotals(2, { ...totals, requests: 1, uncounted: 0, writtenHour: 0 })).toBe(
      "[conversation 2 so far: 1 request · 12 sent at full price · 4696 read from the cache · 2382 written to it · 30 generated]\n",
    );
  });

  test("ends with the estimate at list prices, free, or nothing when no price is known", () => {
    const totals = {
      requests: 2,
      uncounted: 0,
      sent: 1,
      read: 0,
      written: 0,
      writtenHour: 0,
      generated: 2,
    };
    const ending = (costs: Partial<CostTotals>) =>
      formatTotals(1, totals, { ...NO_COSTS, ...costs }).split("generated")[1];

    expect(ending({ priced: 2, total: 0.04213 })).toBe(" · about $0.0421 at list prices]\n");
    expect(ending({ priced: 1, unpriced: 1, total: 12.345 })).toBe(
      " · about $12.35 at list prices, 1 with no price]\n",
    );
    expect(ending({ free: 2 })).toBe(" · free]\n");
    expect(ending({ unpriced: 2 })).toBe("]\n");
  });
});

describe("formatQuestionAsked", () => {
  test("gives each question a line with its options, and the user's own words last", () => {
    expect(
      formatQuestionAsked([
        {
          question: "Which framework?",
          options: [{ label: "React" }, { label: "Plain HTML" }],
          multiple: false,
        },
        {
          question: "Which checks?",
          options: [{ label: "Types" }, { label: "Tests" }],
          multiple: true,
        },
      ]),
    ).toBe(
      "[ask_user asks: Which framework? React · Plain HTML · or in your own words]\n" +
        "[ask_user asks: Which checks? Types · Tests · or in your own words]\n",
    );
  });
});

describe("formatSessionTitled", () => {
  test("names the title the first turn gave the session, on a line of its own (ADR-0059)", () => {
    expect(formatSessionTitled("Implement Widget")).toBe("[session title: Implement Widget]\n");
  });
});

describe("formatPromptSuggested", () => {
  test("names the next prompt a reply suggested, on a line of its own", () => {
    expect(formatPromptSuggested("Show the same idea in Python")).toBe(
      "[suggests: Show the same idea in Python]\n",
    );
  });
});
