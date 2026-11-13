import { describe, expect, test } from "bun:test";
import { parseCommand } from "./command.ts";

describe("parseCommand", () => {
  test("accepts a prompt with its text", () => {
    expect(parseCommand({ kind: "prompt", text: "Say hello" })).toStrictEqual({
      ok: true,
      command: { kind: "prompt", text: "Say hello" },
    });
  });

  test("keeps only the fields a command has", () => {
    const parsed = parseCommand({ kind: "prompt", text: "hi", extra: 1 });

    expect(parsed).toStrictEqual({ ok: true, command: { kind: "prompt", text: "hi" } });
  });

  test.each([null, "prompt", 7, [["prompt"]], undefined])(
    "refuses %p, which is not an object",
    (value) => {
      expect(parseCommand(value)).toStrictEqual({
        ok: false,
        problem: "A command must be a JSON object",
      });
    },
  );

  test("accepts a cancel command, and keeps nothing else that came with it", () => {
    expect(parseCommand({ kind: "cancel", text: "ignored", extra: 1 })).toStrictEqual({
      ok: true,
      command: { kind: "cancel" },
    });
  });

  test("keeps the conversation a prompt or a cancel names", () => {
    expect(parseCommand({ kind: "prompt", text: "hi", conversation: 32 })).toStrictEqual({
      ok: true,
      command: { kind: "prompt", text: "hi", conversation: 32 },
    });
    expect(parseCommand({ kind: "cancel", conversation: 32 })).toStrictEqual({
      ok: true,
      command: { kind: "cancel", conversation: 32 },
    });
  });

  test.each(["32", 0, 1.5, null])("refuses a conversation that is %p", (conversation) => {
    expect(parseCommand({ kind: "prompt", text: "hi", conversation })).toStrictEqual({
      ok: false,
      problem: 'A command\'s "conversation", when given, must be the id of a conversation',
    });
  });

  test("keeps the conversation a remove, a restore or a fork names", () => {
    for (const kind of ["remove", "restore"] as const) {
      expect(parseCommand({ kind, item: 7, conversation: 32 })).toStrictEqual({
        ok: true,
        command: { kind, item: 7, conversation: 32 },
      });
    }
    expect(parseCommand({ kind: "fork", after: 7, conversation: 32 })).toStrictEqual({
      ok: true,
      command: { kind: "fork", after: 7, conversation: 32 },
    });
  });

  test("accepts a fork command that names the item to start after", () => {
    expect(parseCommand({ kind: "fork", after: 21, text: "ignored" })).toStrictEqual({
      ok: true,
      command: { kind: "fork", after: 21 },
    });
    expect(parseCommand({ kind: "fork" })).toStrictEqual({
      ok: false,
      problem: 'A fork command needs an "after": the id of an item of the history',
    });
  });

  test.each(["remove", "restore"] as const)("accepts a %s command that names an item", (kind) => {
    expect(parseCommand({ kind, item: 26, extra: 1 })).toStrictEqual({
      ok: true,
      command: { kind, item: 26 },
    });
  });

  test.each([undefined, "26", 0, -1, 1.5, Number.NaN, null])(
    "refuses a remove command whose item is %p",
    (item) => {
      expect(parseCommand({ kind: "remove", item })).toStrictEqual({
        ok: false,
        problem: 'A remove command needs an "item": the id of an item of the history',
      });
    },
  );

  test("names the kind it does not know", () => {
    expect(parseCommand({ kind: "shell", text: "rm -rf /" })).toStrictEqual({
      ok: false,
      problem: 'Unknown command kind: "shell"',
    });
    expect(parseCommand({ text: "hi" })).toStrictEqual({
      ok: false,
      problem: "Unknown command kind: none",
    });
  });

  test.each([undefined, "", "   \n", 5, { text: "hi" }])(
    "refuses a prompt whose text is %p",
    (text) => {
      expect(parseCommand({ kind: "prompt", text })).toMatchObject({ ok: false });
    },
  );
});
