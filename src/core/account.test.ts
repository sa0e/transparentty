import { describe, expect, test } from "bun:test";
import { applyAccountEvent, monthOf, NO_ACCOUNT } from "./account.ts";
import type { EventBody } from "./agent-event.ts";
import { createEventLog } from "./event-log.ts";

const MONTH = {
  month: "2026-11",
  spent: 12.5,
  byModel: [{ model: "claude-opus-5-5", spent: 12.5 }],
  refreshedAt: "2026-11-24T23:57:24Z",
} as const;

/** A log, and the account as the page would fold it. */
function session() {
  let now = 1_000;
  const log = createEventLog(() => now++);
  const add = (body: EventBody, parent?: number) => log.append(body, parent).id;
  const ask = () => add({ kind: "account_read_asked", provider: "anthropic", why: "open" });
  const state = () => log.since().reduce(applyAccountEvent, NO_ACCOUNT);
  return { add, ask, state };
}

describe("applyAccountEvent", () => {
  test("knows of no key before an asking, and of one while it waits", () => {
    const { ask, state } = session();
    expect(state()).toEqual({ keyed: false });

    const asked = ask();
    expect(state()).toEqual({ keyed: true, asking: asked });
  });

  test("keeps the month read with when it came, and a failure after it beside it", () => {
    const { add, ask, state } = session();
    const first = ask();
    add({ kind: "account_read", provider: "anthropic", ...MONTH }, first);
    expect(state()).toEqual({ keyed: true, read: { ...MONTH, at: 1_001 } });

    const second = ask();
    add(
      {
        kind: "account_not_read",
        provider: "anthropic",
        error: { name: "NetworkError", message: "Request to Anthropic failed" },
      },
      second,
    );
    expect(state()).toEqual({
      keyed: true,
      read: { ...MONTH, at: 1_001 },
      failed: { message: "Request to Anthropic failed", at: 1_003 },
    });

    add({ kind: "account_read", provider: "anthropic", ...MONTH, spent: 13 }, ask());
    expect(state()).toMatchObject({ read: { spent: 13 } });
    expect(state()).not.toHaveProperty("failed");
  });

  test("still waits for a newer asking when an older one answers", () => {
    const { add, ask, state } = session();
    const older = ask();
    const newer = ask();
    add({ kind: "account_read", provider: "anthropic", ...MONTH }, older);
    expect(state().asking).toBe(newer);
  });

  test("forgets the account when its key is cleared, or a saved session opens again", () => {
    const cleared = session();
    cleared.add({ kind: "account_read", provider: "anthropic", ...MONTH }, cleared.ask());
    cleared.add({
      kind: "settings_saved",
      file: "/c/settings.json",
      changed: [{ name: "ANTHROPIC_ADMIN_KEY", secret: "cleared" }],
    });
    expect(cleared.state()).toEqual(NO_ACCOUNT);

    const set = session();
    set.ask();
    set.add({
      kind: "settings_saved",
      file: "/c/settings.json",
      changed: [{ name: "ANTHROPIC_ADMIN_KEY", secret: "set" }],
    });
    expect(set.state().keyed).toBe(true);

    const reopened = session();
    reopened.add({ kind: "account_read", provider: "anthropic", ...MONTH }, reopened.ask());
    reopened.add({ kind: "session_started", session: "s", file: "/s.jsonl" });
    expect(reopened.state().read).toBeDefined();
    reopened.add({ kind: "session_started", session: "s", file: "/s.jsonl", resumedAfter: 3 });
    expect(reopened.state()).toEqual(NO_ACCOUNT);
  });
});

describe("monthOf", () => {
  test("names the month in UTC", () => {
    expect(monthOf(new Date("2026-12-01T00:00:00Z"))).toBe("2026-12");
    expect(monthOf(new Date("2026-11-30T23:59:59Z"))).toBe("2026-11");
  });
});
