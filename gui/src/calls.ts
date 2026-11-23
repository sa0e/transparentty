/**
 * What the page knows of each tool call beyond its run and its result, which
 * come from core's history: the ask a call waited on, with what it would have
 * done; who answered it, a rule by its id (ADR-0026); its main argument; the
 * change it made to a file; its output while it runs; the questions an
 * `ask_user` run put and their answers; and when it was asked about, started
 * and ended. Read from the log alone, a fold like the others.
 */

import type { AgentEvent, EventId } from "../../src/core/agent-event.ts";
import type { Question, QuestionAnswer } from "../../src/core/question.ts";
import type { Argument, Target } from "../../src/core/rules.ts";
import type { FileChange, Preview } from "../../src/core/tool.ts";

/** Who answered an ask: a client, nobody, or a rule, from the file or made this run. */
export type Decision = {
  readonly by: "client" | "nobody" | "rule";
  readonly rule?: string;
  readonly from?: "file" | "run";
};

/** One call, by the id of its block in the reply. */
export type CallView = {
  /**
   * The ask it waited on: its id, which an answer names, what it would do,
   * whether it still waits, and what a rule made from it would match.
   */
  readonly ask?: {
    readonly id: EventId;
    readonly preview?: Preview;
    readonly open: boolean;
    readonly argument?: Argument;
  };
  /** Who answered its ask. */
  readonly decision?: Decision;
  /** The rule Always allow made from its ask, by id. */
  readonly made?: string;
  /** Its path or its command as its tool worked it out (`call_target`), secrets masked. */
  readonly target?: Target;
  /** What its run did to a file, once the run has ended. */
  readonly change?: FileChange;
  /** Its output as it arrived, its last lines only, while it runs. */
  readonly output?: string;
  /**
   * The questions its run put to the user (ADR-0038): their id, which an
   * answer names, whether they still wait, and the answers once given, or
   * that nobody could answer. A stop ends the wait with no answers.
   */
  /** The subagent its run started or spoke to, for a call that does (ADR-0039). */
  readonly subagent?: EventId;
  /** The prompt its run gave that subagent, whose work is this call's. */
  readonly subagentPrompt?: EventId;
  readonly question?: {
    readonly id: EventId;
    readonly questions: readonly Question[];
    readonly open: boolean;
    readonly answers?: readonly QuestionAnswer[];
    readonly nobody?: true;
  };
  /** When its ask, its run, and its run's end or its skip were recorded, in the log's time. */
  readonly askedAt?: number;
  readonly startedAt?: number;
  readonly endedAt?: number;
};

export type CallsView = {
  readonly byItem: ReadonlyMap<EventId, CallView>;
  /** Each run's call, by its `tool_run_started`. */
  readonly itemOfRun: ReadonlyMap<EventId, EventId>;
  /** Each ask's call, by its `permission_asked`. */
  readonly itemOfAsk: ReadonlyMap<EventId, EventId>;
  /** Each answer's call, by its `permission_answered`, for the rule an Always allow made. */
  readonly itemOfAnswer: ReadonlyMap<EventId, EventId>;
  /** Each call's questions, by their `question_asked`. */
  readonly itemOfQuestion: ReadonlyMap<EventId, EventId>;
  /** What each tool is matched by, from `tools_available`. */
  readonly argumentOf: ReadonlyMap<string, Argument>;
  /** Where each rule came from, by id. */
  readonly ruleFrom: ReadonlyMap<string, "file" | "run">;
};

export const NO_CALLS: CallsView = {
  byItem: new Map(),
  itemOfRun: new Map(),
  itemOfAsk: new Map(),
  itemOfAnswer: new Map(),
  itemOfQuestion: new Map(),
  argumentOf: new Map(),
  ruleFrom: new Map(),
};

/** How many lines of live output a card keeps; the result holds the start and the end. */
export const OUTPUT_LINES = 200;

export function applyCallsEvent(view: CallsView, event: AgentEvent): CallsView {
  switch (event.kind) {
    case "tools_available": {
      const argumentOf = new Map<string, Argument>();
      for (const { name, argument } of event.tools)
        if (argument !== undefined) argumentOf.set(name, argument);
      return { ...view, argumentOf };
    }
    case "rules_available":
      return {
        ...view,
        ruleFrom: new Map([
          ...view.ruleFrom,
          ...event.rules.map(({ id }) => [id, "file"] as const),
        ]),
      };
    case "rule_added": {
      const ruleFrom = new Map(view.ruleFrom).set(event.rule.id, "run");
      const item = event.parent === undefined ? undefined : view.itemOfAnswer.get(event.parent);
      if (item === undefined) return { ...view, ruleFrom };
      return { ...updated(view, item, (call) => ({ ...call, made: event.rule.id })), ruleFrom };
    }
    case "call_target":
      return updated(view, event.item, (call) => ({ ...call, target: event.target }));
    case "permission_asked": {
      const argument = view.argumentOf.get(event.name);
      const ask = {
        id: event.id,
        open: true,
        ...(event.preview === undefined ? {} : { preview: event.preview }),
        ...(argument === undefined ? {} : { argument }),
      };
      const itemOfAsk = new Map(view.itemOfAsk).set(event.id, event.item);
      const asked = updated(view, event.item, (call) => ({ ...call, ask, askedAt: event.time }));
      return { ...asked, itemOfAsk };
    }
    case "permission_answered": {
      const item = event.parent === undefined ? undefined : view.itemOfAsk.get(event.parent);
      if (item === undefined) return view;
      const { by, rule } = event;
      const from = rule === undefined ? undefined : view.ruleFrom.get(rule);
      const decision: Decision = {
        by,
        ...(rule === undefined ? {} : { rule }),
        ...(from === undefined ? {} : { from }),
      };
      const itemOfAnswer = new Map(view.itemOfAnswer).set(event.id, item);
      const answered = updated(view, item, (call) => ({ ...call, decision }));
      return { ...closeAsk(answered, item), itemOfAnswer };
    }
    case "tool_run_skipped":
      // A stop ends a wait with no answer.
      return closeAsk(
        updated(view, event.item, (call) => ({ ...call, endedAt: event.time })),
        event.item,
      );
    case "tool_run_started": {
      const itemOfRun = new Map(view.itemOfRun).set(event.id, event.item);
      const started = updated(view, event.item, (call) => ({ ...call, startedAt: event.time }));
      return { ...closeAsk(started, event.item), itemOfRun };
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
      const { change, time: endedAt } = event;
      return updated(view, item, ({ output: _, question, ...call }) => ({
        ...call,
        // A run that ends while its questions wait was stopped: they wait no more.
        ...(question === undefined ? {} : { question: { ...question, open: false } }),
        ...(change === undefined ? {} : { change }),
        endedAt,
      }));
    }
    case "conversation_started": {
      // A subagent hangs under the run of the call that started it (ADR-0039, decision 6).
      const item =
        event.boss === undefined || event.parent === undefined
          ? undefined
          : view.itemOfRun.get(event.parent);
      return item === undefined
        ? view
        : updated(view, item, (call) => ({ ...call, subagent: event.id }));
    }
    case "prompt_submitted": {
      // A boss's prompt to its subagent names the run of the call that sent it (ADR-0039).
      const item = event.run === undefined ? undefined : view.itemOfRun.get(event.run);
      const { parent } = event;
      return item === undefined || parent === undefined
        ? view
        : updated(view, item, (call) => ({ ...call, subagent: parent, subagentPrompt: event.id }));
    }
    case "question_asked": {
      const item = event.parent === undefined ? undefined : view.itemOfRun.get(event.parent);
      if (item === undefined) return view;
      const question = { id: event.id, questions: event.questions, open: true };
      const itemOfQuestion = new Map(view.itemOfQuestion).set(event.id, item);
      return { ...updated(view, item, (call) => ({ ...call, question })), itemOfQuestion };
    }
    case "question_answered": {
      const item = event.parent === undefined ? undefined : view.itemOfQuestion.get(event.parent);
      const { answers } = event;
      return item === undefined
        ? view
        : updated(view, item, ({ question, ...call }) =>
            question === undefined
              ? call
              : {
                  ...call,
                  question: {
                    ...question,
                    open: false,
                    ...(answers === undefined ? {} : { answers }),
                    ...(event.by === "nobody" ? { nobody: true as const } : {}),
                  },
                },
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

/**
 * What a call is about, for the one line of its card: its path or its command
 * as its tool worked it out (`call_target`). Until then, for a tool that gives
 * a path, the first whole path in its input so far, so that a file being
 * written is named while its contents still arrive. A command waits for its
 * target, which has its secrets masked. Nothing for a tool without a main
 * argument.
 */
export function whatOf(
  argument: Argument | undefined,
  input: string,
  target: Target | undefined,
): string | undefined {
  if (target !== undefined) return "path" in target ? target.path : target.command;
  if (argument !== "path") return undefined;
  // A key's string value, closed; a quote inside a value is escaped, so this cannot start inside one.
  const literal = /"path"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(input)?.[1];
  if (literal === undefined) return undefined;
  try {
    const path: unknown = JSON.parse(literal);
    return typeof path === "string" ? path : undefined;
  } catch {
    return undefined;
  }
}

/** How many lines a result may have before its card folds it. */
export const RESULT_LINES = 3;

/** A result's count of lines when its card folds it, its last newline aside; nothing when it is shown whole. */
export function foldedLines(text: string): number | undefined {
  const lines = text.trimEnd().split("\n").length;
  return lines > RESULT_LINES ? lines : undefined;
}

/**
 * A diff's lines, each with its kind, for drawing: added, removed, a hunk's
 * heading, or context. The file's `---` and `+++` headers come only before the
 * first hunk's heading; after it a line's first character is its kind, so a
 * removed line that reads `---` is still a removed line.
 */
export function diffLines(
  diff: string,
): { readonly kind: "add" | "del" | "hunk" | "ctx"; readonly text: string }[] {
  let inHunk = false;
  return diff.split("\n").map((text) => {
    if (text.startsWith("@@")) {
      inHunk = true;
      return { kind: "hunk", text };
    }
    if (text.startsWith("+") && (inHunk || !text.startsWith("+++"))) return { kind: "add", text };
    if (text.startsWith("-") && (inHunk || !text.startsWith("---"))) return { kind: "del", text };
    return { kind: "ctx", text };
  });
}
