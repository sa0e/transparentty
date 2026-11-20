import { describe, expect, test } from "bun:test";
import { MAX_ADDRESS, webAddress } from "./link.ts";

describe("webAddress", () => {
  test("takes an http or https address, as the browser would read it", () => {
    expect(webAddress("https://example.com/klondike?a=1&b=2#rules")).toBe(
      "https://example.com/klondike?a=1&b=2#rules",
    );
    expect(webAddress("http://EXAMPLE.com")).toBe("http://example.com/");
  });

  test("takes no other kind of address, nor a relative path", () => {
    for (const address of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "mailto:someone@example.com",
      "data:text/html,<b>x</b>",
      "game.js",
      "/etc/passwd",
      "-help",
      "",
    ]) {
      expect(webAddress(address)).toBeUndefined();
    }
  });

  test("takes nothing with a space or a control character in it, which a program could split", () => {
    expect(webAddress("https://example.com/a b")).toBeUndefined();
    expect(webAddress("https://example.com/a\nb")).toBeUndefined();
    expect(webAddress("https://example.com/\u0000")).toBeUndefined();
  });

  test("takes nothing longer than the most it opens", () => {
    const long = `https://example.com/${"a".repeat(MAX_ADDRESS)}`;
    expect(webAddress(long)).toBeUndefined();
  });
});
