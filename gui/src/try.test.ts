import { describe, expect, test } from "bun:test";
import type { TriedCall, TriedSessions } from "../../src/core/try-rules.ts";
import { happenedText, triedCallText, triedText, wouldText } from "./text.ts";
import { groupsOf, loosens } from "./try.ts";

const call = (item: number, more: Partial<TriedCall> = {}): TriedCall => ({
  item,
  name: "run_command",
  target: { command: "ls" },
  happened: { kind: "you", answer: "allow" },
  now: { kind: "asks" },
  differs: false,
  ...more,
});

const TRIED: TriedSessions = {
  sessions: [
    {
      session: "newer",
      title: "Leave a note",
      calls: [
        call(1),
        call(2, {
          name: "write_file",
          target: { path: "notes.txt" },
          happened: { kind: "you", answer: "deny" },
          now: { kind: "rule", effect: "allow", rule: "notes" },
          differs: true,
        }),
      ],
    },
    { session: "older", title: "Look around", calls: [call(3)] },
  ],
  calls: 3,
  differ: 1,
  unreadable: 0,
};

describe("groupsOf", () => {
  test("shows only the calls that would come out otherwise, leaving out a session with none", () => {
    expect(
      groupsOf(TRIED, false).map(({ session, title, calls }) => [
        session,
        title,
        calls.map(({ item }) => item),
      ]),
    ).toEqual([["newer", "Leave a note", [2]]]);
  });

  test("shows every call of every session when asked to, in the agent's order", () => {
    expect(groupsOf(TRIED, true).map(({ session, calls }) => [session, calls.length])).toEqual([
      ["newer", 2],
      ["older", 1],
    ]);
  });
});

describe("loosens", () => {
  test("is a call that was stopped and would go through", () => {
    const allowed = { kind: "rule", effect: "allow", rule: "x" } as const;
    expect(loosens(call(1, { happened: { kind: "you", answer: "deny" }, now: allowed }))).toBe(
      true,
    );
    expect(loosens(call(1, { happened: { kind: "nobody" }, now: { kind: "runs" } }))).toBe(true);
    expect(
      loosens(call(1, { happened: { kind: "rule", effect: "deny", rule: "y" }, now: allowed })),
    ).toBe(true);
    expect(loosens(call(1, { happened: { kind: "you", answer: "allow" }, now: allowed }))).toBe(
      false,
    );
    expect(loosens(call(1, { happened: { kind: "you", answer: "deny" } }))).toBe(false);
  });
});

describe("Try's words", () => {
  test("say what happened and what would, name the call, and count the answer", () => {
    expect(
      [
        { kind: "ran" },
        { kind: "rule", effect: "deny", rule: "no-src" },
        { kind: "you", answer: "allow", always: true },
        { kind: "you", answer: "deny" },
        { kind: "nobody" },
        { kind: "not_decided" },
      ].map((happened) => happenedText(happened as TriedCall["happened"])),
    ).toEqual([
      "ran (it only reads)",
      "denied by no-src",
      "you allowed it for the run",
      "you denied it",
      "denied with nobody to ask",
      "never decided",
    ]);
    expect(
      [{ kind: "runs" }, { kind: "rule", effect: "allow", rule: "notes" }, { kind: "asks" }].map(
        (now) => wouldText(now as TriedCall["now"]),
      ),
    ).toEqual(["would run", "would be allowed by notes", "would ask"]);
    expect(triedCallText(call(1))).toBe("run_command ls");
    expect(
      triedCallText(call(1, { name: "edit_file", target: { path: "src/a.ts" }, fromInput: true })),
    ).toBe("edit_file src/a.ts (read from its input)");
    const { target: _none, ...noArgument } = call(1, { name: "timer" });
    expect(triedCallText(noArgument)).toBe("timer");
    expect(triedText(TRIED)).toBe("3 calls in 2 sessions · 1 would come out otherwise");
    expect(triedText({ ...TRIED, unreadable: 1 })).toBe(
      "3 calls in 2 sessions · 1 would come out otherwise · 1 file could not be read",
    );
  });
});
