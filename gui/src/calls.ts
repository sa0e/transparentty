/**
 * What the page knows of each tool call beyond its run and its result, which
 * come from core's history: the ask a call waited on, with what it would have
 * done; the change it made to a file; and its output while it runs. Read from
 * the log alone, a fold like the others.
 */

import type { AgentEvent, EventId } from "../../src/core/agent-event.ts";
import type { FileChange, Preview } from "../../src/core/tool.ts";

/** One call, by the id of its block in the reply. */
export type CallView = {
  /** The ask it waited on: its id, which an answer names, what it would do, and whether it still waits. */
  readonly ask?: { readonly id: EventId; readonly preview?: Preview; readonly open: boolean };
  /** What its run did to a file, once the run has ended. */
  readonly change?: FileChange;
  /** Its output as it arrived, its last lines only, while it runs. */
  readonly output?: string;
};

export type CallsView = {
  readonly byItem: ReadonlyMap<EventId, CallView>;
  /** Each run's call, by its `tool_run_started`. */
  readonly itemOfRun: ReadonlyMap<EventId, EventId>;
  /** Each ask's call, by its `permission_asked`. */
  readonly itemOfAsk: ReadonlyMap<EventId, EventId>;
};

export const NO_CALLS: CallsView = {
  byItem: new Map(),
  itemOfRun: new Map(),
  itemOfAsk: new Map(),
};

/** How many lines of live output a card keeps; the result holds the start and the end. */
export const OUTPUT_LINES = 200;

export function applyCallsEvent(view: CallsView, event: AgentEvent): CallsView {
  switch (event.kind) {
    case "permission_asked": {
      const ask = {
        id: event.id,
        open: true,
        ...(event.preview === undefined ? {} : { preview: event.preview }),
      };
      const itemOfAsk = new Map(view.itemOfAsk).set(event.id, event.item);
      return { ...updated(view, event.item, (call) => ({ ...call, ask })), itemOfAsk };
    }
    case "permission_answered": {
      const item = event.parent === undefined ? undefined : view.itemOfAsk.get(event.parent);
      return item === undefined ? view : closeAsk(view, item);
    }
    case "tool_run_skipped":
      // A stop ends a wait with no answer.
      return closeAsk(view, event.item);
    case "tool_run_started": {
      const itemOfRun = new Map(view.itemOfRun).set(event.id, event.item);
      return { ...closeAsk(view, event.item), itemOfRun };
    }
    case "tool_run_output": {
      const item = event.parent === undefined ? undefined : view.itemOfRun.get(event.parent);
      if (item === undefined || event.text === "") return view;
      return updated(view, item, (call) => ({
        ...call,
        output: lastLines(`${call.output ?? ""}${event.text}`),
      }));
    }
    case "tool_run_finished": {
      const item = event.parent === undefined ? undefined : view.itemOfRun.get(event.parent);
      if (item === undefined) return view;
      const { change } = event;
      return updated(view, item, ({ output: _, ...call }) =>
        change === undefined ? call : { ...call, change },
      );
    }
    default:
      return view;
  }
}

function updated(view: CallsView, item: EventId, change: (call: CallView) => CallView): CallsView {
  return { ...view, byItem: new Map(view.byItem).set(item, change(view.byItem.get(item) ?? {})) };
}

function closeAsk(view: CallsView, item: EventId): CallsView {
  const ask = view.byItem.get(item)?.ask;
  if (ask === undefined || !ask.open) return view;
  return updated(view, item, (call) => ({ ...call, ask: { ...ask, open: false } }));
}

function lastLines(text: string): string {
  const lines = text.split("\n");
  return lines.length <= OUTPUT_LINES ? text : lines.slice(-OUTPUT_LINES).join("\n");
}

/** A diff's lines, each with its kind, for drawing: added, removed, a hunk's heading, or context. */
export function diffLines(
  diff: string,
): { readonly kind: "add" | "del" | "hunk" | "ctx"; readonly text: string }[] {
  return diff.split("\n").map((text) => {
    if (text.startsWith("@@")) return { kind: "hunk", text };
    if (text.startsWith("+") && !text.startsWith("+++")) return { kind: "add", text };
    if (text.startsWith("-") && !text.startsWith("---")) return { kind: "del", text };
    return { kind: "ctx", text };
  });
}
