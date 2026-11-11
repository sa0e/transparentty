import { describe, expect, test } from "bun:test";
import {
  formatClientPrompt,
  formatRefusal,
  formatServerStarted,
  formatToken,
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

describe("formatToken", () => {
  test("shows the token on a line of its own", () => {
    expect(formatToken("abc123")).toBe("[token: abc123]\n");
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
      "[refused GET /events from http://evil.example: requests from web pages are not allowed]\n",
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
      "[refused GET /a\\u000ab from x\\u001b[31mred\\u009b\\u007f: requests from web pages are not allowed]\n",
    );
  });
});

describe("formatClientPrompt", () => {
  test("shows a prompt that did not come from this terminal", () => {
    expect(formatClientPrompt("Say hello")).toBe("[prompt from a client] Say hello\n");
  });
});
