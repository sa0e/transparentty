import { describe, expect, test } from "bun:test";
import { sentHeaders } from "./sent-headers.ts";

describe("sentHeaders", () => {
  test("sets the six headers the runtime would add, to the values it would send", () => {
    const headers = sentHeaders(
      "http://127.0.0.1:8080/v1/chat/completions",
      { "content-type": "application/json" },
      '{"say":"hi"}',
    );

    expect(Object.fromEntries(headers)).toEqual({
      accept: "*/*",
      "accept-encoding": "gzip, deflate, br, zstd",
      connection: "keep-alive",
      "content-length": "12",
      "content-type": "application/json",
      host: "127.0.0.1:8080",
      "user-agent": navigator.userAgent,
    });
  });

  test("keeps a value it was given, whatever the capitals in its name", () => {
    const headers = sentHeaders(
      "https://api.example/v1/messages",
      { "User-Agent": "Anthropic/JS 1.5.0", Accept: "application/json", Connection: "close" },
      "{}",
    );

    expect(headers.get("user-agent")).toBe("Anthropic/JS 1.5.0");
    expect(headers.get("accept")).toBe("application/json");
    expect(headers.get("connection")).toBe("close");
  });

  test("leaves the headers it was given as they were", () => {
    const given = new Headers({ "content-type": "application/json" });

    sentHeaders("https://api.example/v1/messages", given, "{}");

    expect([...given.keys()]).toEqual(["content-type"]);
  });

  test.each([
    ["https://api.example:443/v1/models", "api.example"],
    ["http://api.example:80/v1/models", "api.example"],
    ["https://api.example:8443/v1/models", "api.example:8443"],
    ["http://[::1]:8080/v1/models", "[::1]:8080"],
  ])("names the host of %s as %s, a port only when it is not the scheme's own", (url, host) => {
    expect(sentHeaders(url, undefined, undefined).get("host")).toBe(host);
  });

  test("counts the body in bytes, not characters, and sizes nothing without a body", () => {
    const text = '{"text":"naïve ☕"}';

    expect(text.length).toBe(18);
    expect(sentHeaders("https://api.example/", undefined, text).get("content-length")).toBe("21");
    expect(sentHeaders("https://api.example/", undefined, "").get("content-length")).toBe("0");
    expect(sentHeaders("https://api.example/", undefined, undefined).has("content-length")).toBe(
      false,
    );
  });
});
