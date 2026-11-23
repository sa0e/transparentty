import { describe, expect, test } from "bun:test";
import { staysOnAgent } from "./navigation.ts";

const AGENT = "http://127.0.0.1:4321/";

describe("staysOnAgent", () => {
  test("lets the page go anywhere on the agent's own origin", () => {
    expect(staysOnAgent("http://127.0.0.1:4321/", AGENT)).toBe(true);
    expect(staysOnAgent("http://127.0.0.1:4321/x?y=1#token=t", AGENT)).toBe(true);
  });

  test("refuses another port on loopback, another host for it, or another scheme", () => {
    expect(staysOnAgent("http://127.0.0.1:631/", AGENT)).toBe(false);
    expect(staysOnAgent("http://127.0.0.1/", AGENT)).toBe(false);
    expect(staysOnAgent("http://localhost:4321/", AGENT)).toBe(false);
    expect(staysOnAgent("https://127.0.0.1:4321/", AGENT)).toBe(false);
    expect(staysOnAgent("https://example.com/", AGENT)).toBe(false);
  });

  test("refuses an address with no origin of its own, and one that does not parse", () => {
    expect(staysOnAgent("data:text/html,<p>hi</p>", AGENT)).toBe(false);
    expect(staysOnAgent("data:text/html,a", "data:text/html,b")).toBe(false);
    expect(staysOnAgent("not a url", AGENT)).toBe(false);
    expect(staysOnAgent(AGENT, "not a url")).toBe(false);
  });
});
