import { describe, expect, test } from "bun:test";
import {
  CHAT_TEMPLATE,
  dateText,
  fillPlaceholders,
  PROMPT_NAME,
  renamedPrompt,
  STOCK_TEMPLATE,
} from "./system-prompt.ts";

describe("fillPlaceholders", () => {
  test("fills the folder, the date and the platform, and leaves any other brace as written", () => {
    expect(
      fillPlaceholders("In {folder} on {platform}, {date}; {model} and {folder}.", {
        folder: "/work",
        date: "Sunday, 2026-11-15",
        platform: "linux",
      }),
    ).toBe("In /work on linux, Sunday, 2026-11-15; {model} and /work.");
  });

  test("leaves no placeholder of its own unfilled in the stock template", () => {
    const filled = fillPlaceholders(STOCK_TEMPLATE, { folder: "/w", date: "d", platform: "p" });
    expect(filled).not.toMatch(/\{(folder|date|platform)\}/);
    expect(filled).toStartWith(
      "You are a coding agent working with the user in the folder /w, on p. Today is d.",
    );
  });

  test("leaves {folder} as written when there is none, as in a chat (ADR-0053)", () => {
    expect(
      fillPlaceholders("In {folder}, {date}.", { folder: undefined, date: "d", platform: "p" }),
    ).toBe("In {folder}, d.");
  });

  test("fills the chat template whole, which names no folder", () => {
    const filled = fillPlaceholders(CHAT_TEMPLATE, { folder: undefined, date: "d", platform: "p" });
    expect(filled).not.toMatch(/\{(folder|date|platform)\}/);
    expect(filled).toStartWith("You answer the user's questions in a conversation. Today is d;");
  });
});

describe("dateText", () => {
  test("gives the weekday and the day in the time zone given", () => {
    const time = Date.UTC(2026, 10, 16, 2, 0);
    expect(dateText(time, "UTC")).toBe("Monday, 2026-11-16");
    expect(dateText(time, "America/New_York")).toBe("Sunday, 2026-11-15");
  });
});

describe("renamedPrompt (ADR-0053, decision 18)", () => {
  test("reads the default's old name as code, and no other name as anything", () => {
    expect(renamedPrompt("system-prompt")).toBe("code");
    expect(renamedPrompt("code")).toBeUndefined();
    expect(renamedPrompt("review")).toBeUndefined();
  });
});

describe("PROMPT_NAME", () => {
  test("takes a file's name and nothing that could lead elsewhere", () => {
    expect(["system-prompt", "code_review.v2", "A1"].every((name) => PROMPT_NAME.test(name))).toBe(
      true,
    );
    expect(["../x", ".hidden", "a/b", ""].some((name) => PROMPT_NAME.test(name))).toBe(false);
  });
});
