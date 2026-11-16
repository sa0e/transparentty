/**
 * What the Tools panel shows: the tools this run offers, as `tools_available`
 * listed them, each with its input read out of its JSON Schema, and what
 * became of its calls so far, read from core's own history.
 *
 * Like the other view models this holds facts only; the panel words them.
 */

import type { AgentEvent, EventId, ToolListing } from "../../src/core/agent-event.ts";
import type { History, ToolResultBlock } from "../../src/core/history.ts";
import type { ToolOffer } from "../../src/core/provider.ts";

/** The tools the run offers, from its newest `tools_available` event. */
export function applyToolsEvent(
  tools: readonly ToolListing[],
  event: AgentEvent,
): readonly ToolListing[] {
  return event.kind === "tools_available" ? event.tools : tools;
}

export const NO_TOOLS: readonly ToolListing[] = [];

/**
 * Where this run begins in the log: the id of its newest `tools_available`,
 * which every run records once at its start (ADR-0027, decision 9). A session
 * opened again holds its earlier runs before it.
 */
export function applyRunStartEvent(start: EventId, event: AgentEvent): EventId {
  return event.kind === "tools_available" ? event.id : start;
}

/** A tool's size: the characters of its name, description and schema, the same on the desk and here. */
export function sizeOfTool({ name, description, inputSchema }: ToolOffer): number {
  return JSON.stringify({ name, description, inputSchema }).length;
}

/**
 * One field of a tool's input, as far as the panel can read it from the
 * schema: the keywords the schema builder writes, and no others.
 */
export type InputField = {
  readonly name: string;
  readonly type: string;
  readonly required: boolean;
  readonly description?: string;
  readonly minimum?: number;
  readonly maximum?: number;
  /** For a choice of words. */
  readonly words?: readonly string[];
  /** For an array: the kind of its items. */
  readonly items?: string;
};

/**
 * The fields of a tool's input, in the schema's order. `undefined` when the
 * schema is not an object of properties the panel can read; the panel then
 * shows the schema alone.
 */
export function fieldsOf(schema: {
  readonly [keyword: string]: unknown;
}): InputField[] | undefined {
  const { type, properties, required } = schema;
  if (type !== "object" || !isObject(properties)) return undefined;
  const needed = new Set(Array.isArray(required) ? required : []);
  const fields: InputField[] = [];
  for (const [name, property] of Object.entries(properties)) {
    if (!isObject(property)) return undefined;
    const { type: kind, description, minimum, maximum, enum: words, items } = property;
    if (typeof kind !== "string") return undefined;
    const { type: itemKind } = isObject(items) ? items : {};
    fields.push({
      name,
      type: kind,
      required: needed.has(name),
      ...(typeof description === "string" ? { description } : {}),
      ...(typeof minimum === "number" ? { minimum } : {}),
      ...(typeof maximum === "number" ? { maximum } : {}),
      ...(Array.isArray(words) ? { words: words.map(String) } : {}),
      ...(typeof itemKind === "string" ? { items: itemKind } : {}),
    });
  }
  return fields;
}

/** How a tool was used in this run: its calls, by what became of them, and the newest result. */
export type ToolUse = {
  readonly calls: number;
  readonly running: number;
  readonly ended: Readonly<Record<ToolResultBlock["ended"], number>>;
  readonly last: Pick<ToolResultBlock, "ended" | "text"> | undefined;
};

const UNUSED: ToolUse = {
  calls: 0,
  running: 0,
  ended: { done: 0, failed: 0, cancelled: 0, not_run: 0, denied: 0 },
  last: undefined,
};

/**
 * The use of every tool that was called in this run, by its name: calls the
 * model made after `since`, where the run begins. A call counts once it was
 * run or skipped; a run with no result yet is running. Read from the history
 * of every conversation: it is the run's use, not one conversation's.
 */
export function useOf(history: History, since: EventId = 0): ReadonlyMap<string, ToolUse> {
  const use = new Map<string, ToolUse>();
  const answered = new Set<number>();
  for (const message of history.messages) {
    for (const block of message.blocks) {
      // A call an earlier run made, closed when its session was opened again, is that run's.
      if (block.type !== "tool_result" || block.answers <= since) continue;
      answered.add(block.answers);
      const was = use.get(block.name) ?? UNUSED;
      use.set(block.name, {
        ...was,
        calls: was.calls + 1,
        ended: { ...was.ended, [block.ended]: was.ended[block.ended] + 1 },
        last: { ended: block.ended, text: block.text },
      });
    }
  }
  for (const { item, name } of history.runs.values()) {
    if (answered.has(item) || item <= since) continue;
    const was = use.get(name) ?? UNUSED;
    use.set(name, { ...was, calls: was.calls + 1, running: was.running + 1 });
  }
  return use;
}

function isObject(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
