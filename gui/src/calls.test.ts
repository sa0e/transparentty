import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "../../src/core/agent-event.ts";
import {
  applyCallsEvent,
  type CallsView,
  diffLines,
  foldedLines,
  NO_CALLS,
  OUTPUT_LINES,
  RESULT_LINES,
  whatOf,
} from "./calls.ts";
import { resultText } from "./text.ts";

let next = 1;
const at = (body: EventBody, parent?: number): AgentEvent =>
  ({ id: next++, time: 0, ...(parent === undefined ? {} : { parent }), ...body }) as AgentEvent;
const fold = (...events: AgentEvent[]): CallsView => events.reduce(applyCallsEvent, NO_CALLS);

const PREVIEW = {
  summary: "Edits n.txt at line 1: 1 line removed, 1 added.",
  change: {
    path: "n.txt",
    after: "h",
    diff: "--- a/n.txt\n+++ b/n.txt\n@@ -1,1 +1,1 @@\n-first\n+1st",
  },
};

describe("applyCallsEvent, with questions (ADR-0038)", () => {
  const question = {
    question: "Which?",
    options: [{ label: "A" }, { label: "B" }],
    multiple: false,
  };

  test("keeps a run's questions open under its call until they are answered, then the answers", () => {
    next = 200;
    const started = at({ kind: "tool_run_started", item: 7, name: "ask_user" }, 3);
    const asked = at({ kind: "question_asked", questions: [question] }, started.id);
    const waiting = fold(started, asked);
    const answers = [{ chosen: [], text: "Neither" }];
    const answered = applyCallsEvent(
      waiting,
      at({ kind: "question_answered", by: "client", answers }, asked.id),
    );

    expect(waiting.byItem.get(7)?.question).toEqual({
      id: asked.id,
      questions: [question],
      open: true,
    });
    expect(answered.byItem.get(7)?.question).toEqual({
      id: asked.id,
      questions: [question],
      open: false,
      answers,
    });
  });

  test("says when nobody could answer, and closes questions whose run ended unanswered", () => {
    next = 220;
    const started = at({ kind: "tool_run_started", item: 7, name: "ask_user" }, 3);
    const asked = at({ kind: "question_asked", questions: [question] }, started.id);
    const nobody = fold(started, asked, at({ kind: "question_answered", by: "nobody" }, asked.id));
    const stopped = fold(
      started,
      asked,
      at({ kind: "tool_run_finished", outcome: { kind: "cancelled" } }, started.id),
    );

    expect(nobody.byItem.get(7)?.question).toMatchObject({ open: false, nobody: true });
    expect(stopped.byItem.get(7)?.question).toMatchObject({ open: false });
    expect(stopped.byItem.get(7)?.question?.answers).toBeUndefined();
  });
});

describe("applyCallsEvent", () => {
  test("keeps a call's ask open with its preview until it is answered", () => {
    next = 10;
    const asked = at({ kind: "permission_asked", item: 5, name: "edit_file", preview: PREVIEW }, 3);
    const waiting = fold(asked);
    const answered = applyCallsEvent(
      waiting,
      at({ kind: "permission_answered", answer: "deny", by: "client" }, asked.id),
    );

    expect(waiting.byItem.get(5)?.ask).toEqual({ id: asked.id, open: true, preview: PREVIEW });
    expect(answered.byItem.get(5)?.ask).toMatchObject({ open: false, preview: PREVIEW });
  });

  test("closes an ask that a stop ended, or whose run started", () => {
    next = 20;
    const asked = at({ kind: "permission_asked", item: 5, name: "edit_file" }, 3);
    const stopped = fold(
      asked,
      at({ kind: "tool_run_skipped", item: 5, name: "edit_file", reason: "stopped", rounds: 1 }, 3),
    );
    const ran = fold(asked, at({ kind: "tool_run_started", item: 5, name: "edit_file" }, 3));

    expect(stopped.byItem.get(5)?.ask?.open).toBe(false);
    expect(ran.byItem.get(5)?.ask?.open).toBe(false);
  });

  test("gathers a run's output while it runs, its last lines only, and keeps its change once it ends", () => {
    next = 30;
    const started = at({ kind: "tool_run_started", item: 7, name: "run_command" }, 3);
    const lines = Array.from({ length: OUTPUT_LINES + 10 }, (_, n) => `line ${n + 1}\n`).join("");
    const running = fold(
      started,
      at({ kind: "tool_run_output", stream: "stdout", text: lines }, started.id),
    );
    const ended = applyCallsEvent(
      running,
      at(
        {
          kind: "tool_run_finished",
          outcome: { kind: "done", text: "Edited" },
          change: PREVIEW.change,
        },
        started.id,
      ),
    );

    expect(running.byItem.get(7)?.output?.startsWith("line 12\n")).toBe(true);
    expect(ended.byItem.get(7)).toEqual({ change: PREVIEW.change, startedAt: 0, endedAt: 0 });
  });
});

describe("applyCallsEvent, with rules", () => {
  const tool = (name: string, argument?: "path" | "command") => ({
    name,
    description: "",
    inputSchema: { type: "object" },
    readOnly: false,
    ...(argument === undefined ? {} : { argument }),
  });

  test("says what an ask's rule would match, and which rule answered it, from the file or the run", () => {
    next = 100;
    const started = fold(
      at({
        kind: "tools_available",
        tools: [tool("clock"), tool("write_file", "path")],
        folder: "/p",
        resultChars: 1,
        searchSeconds: 1,
        commandSeconds: 1,
        withheldFromCommands: [],
        secretsMasked: [],
      }),
      at({
        kind: "rules_available",
        file: ".transparentty/rules.json",
        found: true,
        rules: [{ id: "write-src", effect: "allow", path: "src/**" }],
      }),
    );
    const asked = at({ kind: "permission_asked", item: 5, name: "write_file" }, 3);
    const waiting = applyCallsEvent(started, asked);
    const answered = applyCallsEvent(
      waiting,
      at({ kind: "permission_answered", answer: "allow", by: "rule", rule: "write-src" }, asked.id),
    );

    expect(waiting.byItem.get(5)?.ask).toEqual({ id: asked.id, open: true, argument: "path" });
    expect(answered.byItem.get(5)?.decision).toEqual({
      by: "rule",
      rule: "write-src",
      from: "file",
    });
    const clocked = applyCallsEvent(
      started,
      at({ kind: "permission_asked", item: 9, name: "clock" }, 3),
    );
    expect(clocked.byItem.get(9)?.ask).toEqual({ id: next - 1, open: true });
  });

  test("names the rule an Always allow made on its call, and a later decision by it as made this run", () => {
    next = 200;
    const asked = at({ kind: "permission_asked", item: 5, name: "run_command" }, 3);
    const answer = at(
      { kind: "permission_answered", answer: "allow", by: "client", always: true },
      asked.id,
    );
    const made = fold(
      asked,
      answer,
      at(
        {
          kind: "rule_added",
          rule: { id: "run-1", effect: "allow", tool: "run_command", command: "ls" },
        },
        answer.id,
      ),
    );
    const later = at({ kind: "permission_asked", item: 8, name: "run_command" }, 3);
    const decided = [
      later,
      at({ kind: "permission_answered", answer: "allow", by: "rule", rule: "run-1" }, later.id),
    ].reduce(applyCallsEvent, made);

    expect(made.byItem.get(5)).toMatchObject({ made: "run-1", decision: { by: "client" } });
    expect(decided.byItem.get(8)?.decision).toEqual({ by: "rule", rule: "run-1", from: "run" });
  });
});

describe("diffLines", () => {
  test("names each line of a diff by its kind", () => {
    expect(diffLines(PREVIEW.change.diff).map(({ kind }) => kind)).toEqual([
      "ctx",
      "ctx",
      "hunk",
      "del",
      "add",
    ]);
  });

  test("names a line after the first hunk's heading by its first character, one that reads like a header too", () => {
    // As src/tools/diff.ts writes them: front matter taken off notes.md, and two lines added to a.txt.
    const unfronted =
      "--- a/notes.md\n+++ b/notes.md\n@@ -1,4 +1,1 @@\n----\n-title: x\n----\n # Notes";
    expect(diffLines(unfronted).map(({ kind }) => kind)).toEqual([
      "ctx",
      "ctx",
      "hunk",
      "del",
      "del",
      "del",
      "ctx",
    ]);
    const added = "--- a/a.txt\n+++ b/a.txt\n@@ -1,1 +1,3 @@\n a\n+++x\n+--y";
    expect(diffLines(added).map(({ kind }) => kind)).toEqual([
      "ctx",
      "ctx",
      "hunk",
      "ctx",
      "add",
      "add",
    ]);
  });
});

describe("whatOf", () => {
  test("names a call by the target its tool worked out, a command's with its secrets masked", () => {
    const input = '{"command":"curl -H \'key: sk-1\' x"}';
    expect(whatOf("command", input, { command: "curl -H 'key: ***' x" })).toBe(
      "curl -H 'key: ***' x",
    );
    expect(whatOf("path", '{"path":"./a/../b.txt"}', { path: "b.txt" })).toBe("b.txt");
    // Before its target, a command is not read from the input, which holds it unmasked.
    expect(whatOf("command", input, undefined)).toBeUndefined();
  });

  test("names a file being written by its path as soon as the path has arrived, before its contents", () => {
    const arriving = '{"path":"game/index.html","content":"<!doctype html>\\n<p class=\\"';
    expect(whatOf("path", arriving, undefined)).toBe("game/index.html");
    expect(whatOf("path", '{"path":"game/ind', undefined)).toBeUndefined();
    expect(whatOf("path", '{"content":"x","path" : "a \\"b\\".txt"}', undefined)).toBe('a "b".txt');
    // A "path" inside another value is escaped there, so it is not taken for the key.
    expect(whatOf("path", '{"content":"{\\"path\\":\\"no\\"}","path":"yes"}', undefined)).toBe(
      "yes",
    );
  });

  test("names nothing for a tool without a main argument", () => {
    expect(whatOf(undefined, '{"zone":"Europe/Oslo","path":"x"}', undefined)).toBeUndefined();
  });
});

describe("foldedLines", () => {
  test("folds a result longer than a few lines, its last newline aside, and counts its lines", () => {
    const lines = (count: number) =>
      Array.from({ length: count }, (_, at) => `line ${at}`).join("\n");
    expect(foldedLines(`${lines(RESULT_LINES)}\n`)).toBeUndefined();
    expect(foldedLines("")).toBeUndefined();
    expect(foldedLines(lines(RESULT_LINES + 1))).toBe(RESULT_LINES + 1);
    expect(resultText(foldedLines(lines(1412)) ?? 0)).toBe("Result · 1,412 lines");
  });
});
