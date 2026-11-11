import { describe, expect, test } from "bun:test";
import type { Usage } from "../core/usage.ts";
import {
  formatThinking,
  formatUnrecognizedBlock,
  formatUnrecognizedEvents,
  formatUsage,
} from "./reply-notes.ts";

const FULL_USAGE: Usage = {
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
    const usage: Usage = {
      inputTokens: 15,
      outputTokens: 26,
      thinkingTokens: undefined,
      cacheReadTokens: undefined,
      cacheWriteTokens: undefined,
    };

    expect(formatUsage(usage)).toBe("[tokens] 15 in · 26 out\n");
  });

  test("marks a single unreported cache count as n/a", () => {
    const usage: Usage = { ...FULL_USAGE, cacheReadTokens: 120, cacheWriteTokens: undefined };

    expect(formatUsage(usage)).toContain("cache: 120 read, n/a written");
  });
});

describe("formatThinking", () => {
  test("prints a summary as a labelled, indented block", () => {
    expect(formatThinking("First line.\nSecond line.\n")).toBe(
      "[thinking]\n    First line.\n    Second line.\n\n",
    );
  });

  test.each([
    ["empty", ""],
    ["whitespace only", "  \n"],
  ])("says so when the summary is %s, instead of printing nothing", (_label, summary) => {
    expect(formatThinking(summary)).toBe("[thinking] not returned by the provider\n");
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
