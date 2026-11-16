/**
 * Trying rules against what happened (ADR-0026, decision 4; ADR-0027,
 * decisions 4 and 13): every call of a session's log decided again under
 * proposed rules, the way a call is decided live, and set beside what became
 * of it. Pure: an adapter reads the sessions.
 */

import type { AgentEvent, EventId, ToolListing } from "./agent-event.ts";
import { historyOf } from "./history.ts";
import { type Rule, ruleBook, type Target } from "./rules.ts";
import type { ToolFailure, ToolOutcome } from "./tool.ts";

/** What became of a call, as its session's log tells it. */
export type Happened =
  /** It ran without a decision: its tool only reads, and no rule denied it. */
  | { readonly kind: "ran" }
  | { readonly kind: "rule"; readonly effect: "allow" | "deny"; readonly rule: string }
  /** It was asked about, and you answered; `always` when the answer made a rule for the run. */
  | { readonly kind: "you"; readonly answer: "allow" | "deny"; readonly always?: true }
  /** It was asked about with nobody to answer, so it was denied. */
  | { readonly kind: "nobody" }
  /** It never came to a decision: its input did not fit, its preview failed, or its turn stopped first. */
  | { readonly kind: "not_decided" };

/** What the proposed rules would do with it. */
export type Decision =
  /** Run without asking: its tool only reads, and no rule denies it. */
  | { readonly kind: "runs" }
  | { readonly kind: "rule"; readonly effect: "allow" | "deny"; readonly rule: string }
  | { readonly kind: "asks" };

export type TriedCall = {
  /** The call's block, which its decision events name as `item`. */
  readonly item: EventId;
  readonly name: string;
  /** Its main argument; absent for a tool that has none, or when it can be told from nothing. */
  readonly target?: Target;
  /** The main argument was not recorded and was read from the call's input, with links not followed. */
  readonly fromInput?: true;
  readonly happened: Happened;
  readonly now: Decision;
  /** Whether the proposed rules would change the outcome: run freely, allowed, denied, or asked. */
  readonly differs: boolean;
};

/** Proposed rules tried against a folder's saved sessions (ADR-0027, decision 4): what `POST /rules/try` answers. */
export type TriedSessions = {
  /** Each session that holds a call, most recently used first, with its calls in order. */
  readonly sessions: ReadonlyArray<{
    readonly session: string;
    readonly title: string;
    readonly calls: readonly TriedCall[];
  }>;
  /** How many calls were tried, and how many would come out otherwise. */
  readonly calls: number;
  readonly differ: number;
  /** Sessions whose file cannot be read back, and so were not tried. */
  readonly unreadable: number;
};

/** Every call of a session's events, in the order its replies asked for them, decided again under `rules`. */
export function tryRules(
  events: readonly AgentEvent[],
  rules: readonly Rule[],
): readonly TriedCall[] {
  const book = ruleBook(rules);
  const tools = new Map<string, ToolListing>();
  const targets = new Map<EventId, Target>();
  const asks = new Map<EventId, EventId>();
  const answers = new Map<EventId, Extract<AgentEvent, { kind: "permission_answered" }>>();
  const started = new Set<EventId>();
  /** Each run's call, by the run's id. */
  const runOf = new Map<EventId, EventId>();
  /** Calls whose run ended before their tool ran, as a call whose input did not fit: no rule was asked about them. */
  const refused = new Set<EventId>();
  for (const event of events) {
    if (event.kind === "tools_available")
      for (const tool of event.tools) tools.set(tool.name, tool);
    if (event.kind === "call_target") targets.set(event.item, event.target);
    if (event.kind === "permission_asked") asks.set(event.item, event.id);
    if (event.kind === "permission_answered" && event.parent !== undefined) {
      answers.set(event.parent, event);
    }
    if (event.kind === "tool_run_started") {
      started.add(event.item);
      runOf.set(event.id, event.item);
    }
    if (event.kind === "tool_run_finished" && event.parent !== undefined) {
      const call = runOf.get(event.parent);
      if (call !== undefined && BEFORE_THE_TOOL.has(failureOf(event.outcome))) refused.add(call);
    }
  }
  const calls = historyOf(events).messages.flatMap((message) =>
    message.role === "assistant" && message.outcome.status === "completed"
      ? message.blocks.flatMap((block) => (block.type === "tool_call" ? [block] : []))
      : [],
  );
  return calls.map(({ id, name, input }): TriedCall => {
    const tool = tools.get(name);
    const readOnly = tool?.readOnly ?? false;
    const recorded = targets.get(id);
    const read = recorded === undefined ? targetFromInput(tool?.argument, input) : undefined;
    const target = recorded ?? read;
    const asked = asks.get(id);
    const happened = happenedTo(asked === undefined ? undefined : answers.get(asked), asked, {
      ran: started.has(id) && readOnly && !refused.has(id),
    });
    const rule = book.decide(name, target);
    const now: Decision =
      rule?.effect === "deny" || (rule !== undefined && !readOnly)
        ? { kind: "rule", effect: rule.effect, rule: rule.id }
        : readOnly
          ? { kind: "runs" }
          : { kind: "asks" };
    const then = outcomeOf(happened);
    return {
      item: id,
      name,
      ...(target === undefined ? {} : { target }),
      ...(read === undefined ? {} : { fromInput: true as const }),
      happened,
      now,
      differs: then !== undefined && then !== outcomeOf(now),
    };
  });
}

/** The failures of a call that never reached its tool (ToolFailure's first four). */
const BEFORE_THE_TOOL: ReadonlySet<ToolFailure | undefined> = new Set<ToolFailure>([
  "no_such_tool",
  "not_json",
  "not_read_only",
  "input_refused",
]);

function failureOf(outcome: ToolOutcome): ToolFailure | undefined {
  return outcome.kind === "failed" ? outcome.reason : undefined;
}

function happenedTo(
  answer: Extract<AgentEvent, { kind: "permission_answered" }> | undefined,
  asked: EventId | undefined,
  { ran }: { readonly ran: boolean },
): Happened {
  if (asked === undefined) return ran ? { kind: "ran" } : { kind: "not_decided" };
  // Asked, and never answered: the turn stopped while it waited.
  if (answer === undefined) return { kind: "not_decided" };
  if (answer.by === "rule" && answer.rule !== undefined) {
    return { kind: "rule", effect: answer.answer, rule: answer.rule };
  }
  if (answer.by === "client") {
    return { kind: "you", answer: answer.answer, ...(answer.always ? { always: true } : {}) };
  }
  return { kind: "nobody" };
}

/** What a call came to, whoever decided it; `undefined` for one that never came to a decision. */
function outcomeOf(decision: Happened | Decision): string | undefined {
  switch (decision.kind) {
    case "ran":
    case "runs":
      return "runs";
    case "rule":
      return decision.effect;
    case "you":
    case "nobody":
    case "asks":
      return "asks";
    case "not_decided":
      return undefined;
  }
}

/**
 * The main argument of a call saved before main arguments were recorded, read
 * from its input as the model gave it: a path tidied (`./` and `..` worked
 * out, links not followed), or a command as written.
 */
export function targetFromInput(
  argument: ToolListing["argument"],
  input: string,
): Target | undefined {
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch {
    return undefined;
  }
  const { path = ".", command } = (typeof value === "object" && value !== null ? value : {}) as {
    readonly path?: unknown;
    readonly command?: unknown;
  };
  if (argument === "command") return typeof command === "string" ? { command } : undefined;
  if (argument === "path") return typeof path === "string" ? { path: tidy(path) } : undefined;
  return undefined;
}

/** A relative path with `.` and `..` worked out; one that leaves the folder keeps its `..`. */
function tidy(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === ".." && parts.length > 0 && parts.at(-1) !== "..") parts.pop();
    else parts.push(part);
  }
  return (path.startsWith("/") ? "/" : "") + (parts.join("/") || (path.startsWith("/") ? "" : "."));
}
