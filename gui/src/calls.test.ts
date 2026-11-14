import { describe, expect, test } from "bun:test";
import type { AgentEvent, EventBody } from "../../src/core/agent-event.ts";
import { applyCallsEvent, type CallsView, diffLines, NO_CALLS, OUTPUT_LINES } from "./calls.ts";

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
    expect(ended.byItem.get(7)).toEqual({ change: PREVIEW.change });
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
});
