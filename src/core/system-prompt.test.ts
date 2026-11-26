import { describe, expect, test } from "bun:test";
import {
  CHAT_TEMPLATE,
  dateText,
  fillPlaceholders,
  HARNESS_PROMPTS,
  PROMPT_NAME,
  promptTypeOf,
  renamedPrompt,
  SESSION_TITLE_TEMPLATE,
  STOCK_PROMPTS,
  STOCK_TEMPLATE,
  stockTemplateOf,
} from "./system-prompt.ts";

describe("the prompts the program ships (ADR-0059)", () => {
  test("are two of an agent's and six of the harness's, each its type by its name", () => {
    expect(STOCK_PROMPTS.map(({ name, type }) => `${type} ${name}`)).toEqual([
      "agent code",
      "agent chat",
      "harness ration",
      "harness summary",
      "harness output-limit",
      "harness relief",
      "harness relief-start",
      "harness session-title",
    ]);
    expect(HARNESS_PROMPTS).toEqual(
      STOCK_PROMPTS.flatMap(({ name, type }) => (type === "harness" ? [name] : [])),
    );
    for (const { name, type, template } of STOCK_PROMPTS) {
      expect(promptTypeOf(name)).toBe(type);
      expect(stockTemplateOf(name)).toBe(template);
      expect(PROMPT_NAME.test(name)).toBe(true);
    }
    expect(promptTypeOf("notes")).toBe("agent");
    expect(stockTemplateOf("notes")).toBeUndefined();
  });

  test("ask a new session's first agent for its title in the tag the harness reads", () => {
    expect(SESSION_TITLE_TEMPLATE).toContain("<session-title>Implement Widget</session-title>");
    expect(stockTemplateOf("code")).toBe(STOCK_TEMPLATE);
    expect(stockTemplateOf("chat")).toBe(CHAT_TEMPLATE);
  });
});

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

  test("leaves {folder} as written when there is none, as in a chat (ADR-0054)", () => {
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

describe("renamedPrompt (ADR-0054, decision 18)", () => {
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
