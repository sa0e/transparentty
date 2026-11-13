import { describe, expect, test } from "bun:test";
import {
  formatClientPrompt,
  formatOpenAddress,
  formatRefusal,
  formatServerStarted,
  formatSplit,
  formatStarted,
} from "./server-notes.ts";

const REFUSAL = {
  id: 1,
  time: 0,
  kind: "server_request_refused",
  method: "GET",
  path: "/events",
} as const;

describe("formatServerStarted", () => {
  test("gives the address a client connects to", () => {
    expect(formatServerStarted("127.0.0.1", 4100)).toBe("[listening on http://127.0.0.1:4100]\n");
  });
});

describe("formatOpenAddress", () => {
  test("puts a token made for this run after the #, where a browser keeps it to itself", () => {
    expect(formatOpenAddress("127.0.0.1", 4100, "abc123")).toBe(
      "[open http://127.0.0.1:4100/#token=abc123]\n",
    );
  });

  test("shows no token when it comes from configuration", () => {
    expect(formatOpenAddress("127.0.0.1", 4100, undefined)).toBe(
      "[open http://127.0.0.1:4100/ and enter the token set in TRANSPARENTTY_SERVER_TOKEN]\n",
    );
  });
});

describe("formatRefusal", () => {
  test.each([
    ["host", "[refused GET /events: its Host header names another server]\n"],
    ["token", "[refused GET /events: wrong or missing token]\n"],
  ] as const)("says why a request was refused for its %s", (reason, line) => {
    expect(formatRefusal({ ...REFUSAL, reason })).toBe(line);
  });

  test("names the site whose page sent the request", () => {
    const line = formatRefusal({ ...REFUSAL, reason: "origin", origin: "http://evil.example" });

    expect(line).toBe(
      "[refused GET /events from http://evil.example: requests from other sites' pages are not allowed]\n",
    );
  });

  test("says when later refusals will not be shown", () => {
    const line = formatRefusal({ ...REFUSAL, reason: "token", last: true });

    expect(line).toEndWith("wrong or missing token (further refusals are not shown)]\n");
  });

  test("spells out control characters, so a sender cannot steer the terminal", () => {
    const line = formatRefusal({
      ...REFUSAL,
      reason: "origin",
      path: "/a\nb",
      origin: "x\u001b[31mred\u009b\u007f",
    });

    expect(line).toBe(
      "[refused GET /a\\u000ab from x\\u001b[31mred\\u009b\\u007f: requests from other sites' pages are not allowed]\n",
    );
  });
});

describe("formatClientPrompt", () => {
  test("shows a prompt that did not come from this terminal", () => {
    expect(formatClientPrompt("Say hello")).toBe("[prompt from a client] Say hello\n");
  });
});

describe("formatSplit", () => {
  test("says where a split begins, what it left behind, and who answers it", () => {
    const from = { conversation: 1, after: 9 };

    expect(formatSplit({ id: 75, from })).toBe(
      "[a client started conversation 75 after item 9 of conversation 1]\n",
    );
    expect(
      formatSplit({ id: 75, from, removed: [4], provider: "openai-compatible", model: "local" }),
    ).toBe(
      "[a client started conversation 75 after item 9 of conversation 1, without item 4, answered by openai-compatible · local]\n",
    );
  });
});

describe("formatStarted", () => {
  test("says a conversation was started from nothing, and who answers it", () => {
    expect(formatStarted({ id: 80, provider: "openai-compatible", model: "local" })).toBe(
      "[a client started conversation 80 from nothing, answered by openai-compatible · local]\n",
    );
  });
});
