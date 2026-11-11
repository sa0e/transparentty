import { describe, expect, test } from "bun:test";
import type { UsageReport } from "../core/agent-event.ts";
import {
  formatFailure,
  formatStopReason,
  formatUnrecognizedBlock,
  formatUnrecognizedEvents,
  formatUsage,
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

describe("formatFailure", () => {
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
});
