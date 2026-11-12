import { describe, expect, test } from "bun:test";
import {
  forgetToken,
  keepToken,
  type Page,
  takeToken,
  tokenFromFragment,
  watchForToken,
} from "./token.ts";

/** A stand-in for the browser, recording what was done to it. */
function pageAt(hash: string, stored?: string) {
  const storage = new Map<string, string>(
    stored === undefined ? [] : [["transparentty.token", stored]],
  );
  const replaced: string[] = [];
  const listeners = new Set<() => void>();
  const location = { hash, pathname: "/", search: "" };
  const page: Page = {
    location,
    history: { replaceState: (_data, _unused, url) => replaced.push(url) },
    events: {
      addEventListener: (_type, listener) => void listeners.add(listener),
      removeEventListener: (_type, listener) => void listeners.delete(listener),
    },
    storage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => void storage.set(key, value),
      removeItem: (key) => void storage.delete(key),
    },
  };
  /** What the browser does when the reader changes the part of the address after `#`. */
  const goTo = (next: string): void => {
    location.hash = next;
    for (const listener of [...listeners]) listener();
  };
  return { page, storage, replaced, goTo, listeners };
}

describe("tokenFromFragment", () => {
  test.each([
    ["#token=abc-123_x", "abc-123_x"],
    ["token=abc", "abc"],
    ["#panel=wire&token=abc", "abc"],
  ])("finds the token in %p", (fragment, token) => {
    expect(tokenFromFragment(fragment)).toBe(token);
  });

  test.each(["", "#", "#token=", "#other=abc"])("finds none in %p", (fragment) => {
    expect(tokenFromFragment(fragment)).toBeUndefined();
  });
});

describe("takeToken", () => {
  test("takes the token from the address, keeps it for the tab, and clears the address bar", () => {
    const { page, storage, replaced } = pageAt("#token=abc");

    expect(takeToken(page)).toBe("abc");
    expect([...storage.values()]).toEqual(["abc"]);
    expect(replaced).toEqual(["/"]);
  });

  test("prefers the address over a token the tab already holds", () => {
    const { page } = pageAt("#token=new", "old");

    expect(takeToken(page)).toBe("new");
  });

  test("falls back to the token the tab holds, and leaves the address alone", () => {
    const { page, replaced } = pageAt("", "kept");

    expect(takeToken(page)).toBe("kept");
    expect(replaced).toEqual([]);
  });

  test("has none on a first visit without one in the address", () => {
    expect(takeToken(pageAt("").page)).toBeUndefined();
  });
});

describe("watchForToken", () => {
  test("takes a token that arrives in the address of a page that is already open", () => {
    const { page, storage, replaced, goTo } = pageAt("");
    const taken: string[] = [];
    watchForToken(page, (token) => taken.push(token));

    goTo("#token=from-a-new-run");

    expect(taken).toEqual(["from-a-new-run"]);
    expect(storage.get("transparentty.token")).toBe("from-a-new-run");
    expect(replaced).toEqual(["/"]);
  });

  test("ignores a change of address that carries no token, even when one is kept", () => {
    const { page, goTo } = pageAt("", "kept");
    const taken: string[] = [];
    watchForToken(page, (token) => taken.push(token));

    goTo("#somewhere");

    expect(taken).toEqual([]);
  });

  test("stops when asked to", () => {
    const { page, goTo, listeners } = pageAt("");
    const taken: string[] = [];

    const stop = watchForToken(page, (token) => taken.push(token));
    stop();
    goTo("#token=late");

    expect(listeners.size).toBe(0);
    expect(taken).toEqual([]);
  });
});

describe("keepToken and forgetToken", () => {
  test("a kept token is found again, and a forgotten one is not", () => {
    const { page } = pageAt("");

    keepToken(page, "pasted");
    expect(takeToken(page)).toBe("pasted");

    forgetToken(page);
    expect(takeToken(page)).toBeUndefined();
  });
});
