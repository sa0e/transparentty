/**
 * The port through which the core runs a tool, and the one function that runs
 * a call the model made (ADR-0023, decisions 7 and 9).
 *
 * A tool reaches the core as plain things: what is sent about it, a check of
 * its input, whether it only reads, and a function that runs it. The core
 * never imports the schema builder that makes them. Every way a call can go
 * wrong becomes an outcome the model can read; nothing is thrown.
 */

import type { EventId, ToolListing } from "./agent-event.ts";
import type { ToolOffer } from "./provider.ts";
import type { Answered, Question } from "./question.ts";
import type { ParsedInput } from "./reply.ts";
import type { Argument, Hiding, Target } from "./rules.ts";

/**
 * What a tool's run gives back: the text the model reads, and whether it says
 * the tool failed. A file tool also says which file it saw as it now is, and
 * what it changed, which the log records and the model is not sent.
 */
export type ToolResult = {
  readonly text: string;
  readonly failed: boolean;
  readonly seen?: Seen;
  readonly change?: FileChange;
};

/** A file as the run left it or found it: the path the folder's links lead to, and a SHA-256 of its bytes. */
export type Seen = { readonly path: string; readonly sha256: string };

/** What a write did to a file: its hashes before (none for a new file) and after, and a line diff. */
export type FileChange = {
  readonly path: string;
  readonly before?: string;
  readonly after: string;
  readonly diff: string;
};

/**
 * What a run is told about its conversation: the hash of each file as the
 * conversation last read or wrote it (ADR-0025, decision 4), so a tool can
 * refuse to change a file the model has not seen as it is.
 */
export type RunContext = {
  readonly seen: (path: string) => string | undefined;
  /** Where a run reports output as it arrives, which the turn records live; absent where nothing listens. */
  readonly output?: (text: string, stream: "stdout" | "stderr") => void;
  /** What a walk leaves out, by the deny rules that cover its tool (ADR-0026); nothing when absent. */
  readonly hiding?: readonly Hiding[];
  /** The file of the conversation's memory, as its system prompt recorded it; absent outside an agent's conversation. */
  readonly memory?: string;
  /**
   * Puts questions to the user and waits for the answers (ADR-0038), which
   * the turn records; rejects when the turn is stopped. Absent outside a
   * conversation, where nobody can be asked.
   */
  readonly ask?: (questions: readonly Question[]) => Promise<Answered>;
  /**
   * Starts a subagent on a task, as the profile named or else like its boss,
   * and waits for its turn to end (ADR-0039); rejects when the boss is
   * stopped. Absent outside a conversation, and for a subagent.
   */
  readonly delegate?: (task: string, profile: string | undefined) => Promise<Delegated>;
  /**
   * Sends one of the boss's subagents a new prompt and waits for its turn to
   * end (ADR-0039, increment 3); rejects when the boss is stopped. Absent
   * where `delegate` is.
   */
  readonly message?: (subagent: EventId, text: string) => Promise<Delegated>;
};

/**
 * What became of a subagent's task (ADR-0039): its last reply, when its turn
 * ended; or what it said last, when it reached its limit of rounds; or why
 * its reply failed; or that it was stopped by someone other than its boss;
 * or that the profile named is not there or does not fit.
 */
export type Delegated =
  | {
      readonly ended: "answered" | "unfinished" | "failed" | "stopped";
      readonly subagent: EventId;
      readonly profile?: string;
      readonly model: string;
      readonly text: string;
    }
  | { readonly ended: "unknown_profile" | "unusable_profile"; readonly profile: string }
  /**
   * For a message: no subagent of that number, or one another agent started,
   * each with the subagents this boss started; or one that is answering a
   * prompt already.
   */
  | {
      readonly ended: "unknown_subagent" | "not_yours";
      readonly subagent: EventId;
      readonly yours: readonly EventId[];
    }
  | { readonly ended: "busy"; readonly subagent: EventId }
  /** The user closed the subagent for good: before the message, or while it answered. */
  | { readonly ended: "closed"; readonly subagent: EventId };

/**
 * What a tool would do, worked out before the user is asked (ADR-0025,
 * decision 1, and 4b): a line to read, and for a file tool the change with
 * its diff. Working it out changes nothing.
 */
export type Preview = { readonly summary: string; readonly change?: FileChange };

/** A preview, or why the call would fail, which then fails without asking. */
export type PreviewResult =
  | { readonly ok: true; readonly preview: Preview }
  | { readonly ok: false; readonly text: string };

/** A context that has seen nothing, for a run outside any conversation. */
export const NOTHING_SEEN: RunContext = { seen: () => undefined };

/** A tool: what a request offers about it (its name, its description, its schema), and how it is run. */
export type Tool = ToolOffer & {
  /** Checks an input from the model; each problem names the field it is about. */
  readonly check: (
    input: unknown,
  ) =>
    | { readonly ok: true; readonly value: unknown }
    | { readonly ok: false; readonly problems: readonly string[] };
  /**
   * Whether it only reads (ADR-0004). One that does not is decided by the
   * rules, and asks first when none decides (ADR-0025, ADR-0026); a memory
   * tool runs without asking (`memory`).
   */
  readonly readOnly: boolean;
  /**
   * Runs it on the value its check gave. The signal is the turn's stop. A
   * failure the tool expects is a result marked `failed`; anything it throws
   * is caught by the runner.
   */
  readonly run: (input: unknown, signal: AbortSignal, context: RunContext) => Promise<ToolResult>;
  /**
   * For a tool that does not only read: works out what the run would do, and
   * only reads. It is a function of its own, so a preview cannot write by a
   * tool forgetting a flag. The run checks everything again.
   */
  readonly preview?: (
    input: unknown,
    signal: AbortSignal,
    context: RunContext,
  ) => Promise<PreviewResult>;
  /**
   * The call's main argument, which the rules match (ADR-0026): a file
   * tool's path as every link leads, relative to the folder, or a command's
   * text. Nothing when the tool has none, or the path cannot be opened, in
   * which case the run fails by itself.
   */
  readonly target?: (input: unknown) => Promise<Target | undefined>;
  /** What the rules match the tool by, when `target` gives anything: a path or a command. */
  readonly argument?: Argument;
  /**
   * An agent's memory tool (ADR-0030, decision 8): offered only to a
   * conversation that has a memory, it writes that memory alone, and runs
   * without asking; a deny rule still ends it.
   */
  readonly memory?: true;
  /** A tool that starts subagents (ADR-0039): offered only to an agent that is not one. */
  readonly delegates?: true;
};

/** What a request says about each tool: the same list, in the same order, every time. */
export function offersOf(tools: readonly Tool[]): ToolOffer[] {
  return tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
}

/** What the run records about each tool at its start: its offer, and whether it only reads. */
export function listingOf(tools: readonly Tool[]): ToolListing[] {
  return tools.map(({ name, description, inputSchema, readOnly, argument, memory, delegates }) => ({
    name,
    description,
    inputSchema,
    readOnly,
    ...(argument === undefined ? {} : { argument }),
    ...(memory === undefined ? {} : { memory }),
    ...(delegates === undefined ? {} : { delegates }),
  }));
}

/** Why a call failed: the first four before its tool ran, the last two from the run. */
export type ToolFailure =
  | "no_such_tool"
  | "not_json"
  | "not_read_only"
  | "input_refused"
  | "tool_failed"
  | "tool_threw";

/**
 * How a call ended. Like a reply (ADR-0015) it is done, failed or cancelled:
 * stopped before its run finished, which is not a failure of the tool.
 */
export type ToolOutcome =
  | { readonly kind: "done"; readonly text: string }
  | { readonly kind: "failed"; readonly reason: ToolFailure; readonly text: string }
  | { readonly kind: "cancelled" };

/** A call as the runner needs it: the tool's name, and its input as read when its block ended. */
export type ToolCallInput = { readonly name: string; readonly parsed: ParsedInput };

/** A call that may run: its tool, and its input as the tool's check gave it back. */
export type PreparedCall = { readonly tool: Tool; readonly value: unknown };

/**
 * Finds a call's tool and checks its input, so that nobody is asked about a
 * call that could not run (ADR-0004: the policy sees validated calls only).
 * Runs nothing.
 */
export function prepareToolCall(
  tools: readonly Tool[],
  call: ToolCallInput,
):
  | { readonly ok: true; readonly call: PreparedCall }
  | { readonly ok: false; readonly outcome: ToolOutcome } {
  const tool = tools.find((each) => each.name === call.name);
  if (tool === undefined) return refused(failed("no_such_tool", noSuchTool(call.name, tools)));
  const name = JSON.stringify(tool.name);
  if (!call.parsed.ok) return refused(failed("not_json", `The input of ${name} is not JSON.`));
  const checked = tool.check(call.parsed.value);
  if (!checked.ok) {
    const lines = checked.problems.map((problem) => `- ${problem}`);
    return refused(
      failed(
        "input_refused",
        [`The input of ${name} does not fit its schema:`, ...lines].join("\n"),
      ),
    );
  }
  return { ok: true, call: { tool, value: checked.value } };
}

/**
 * Runs a prepared call. Whoever calls it has asked the user first for a tool
 * that does not only read. A run that settles is its result, even if the stop
 * came meanwhile; a run that throws after the stop was stopped by it, and is
 * cancelled.
 */
export async function runPreparedCall(
  { tool, value }: PreparedCall,
  signal: AbortSignal,
  context: RunContext = NOTHING_SEEN,
): Promise<Ran> {
  if (signal.aborted) return { outcome: { kind: "cancelled" } };
  try {
    const { text, failed: didFail, seen, change } = await tool.run(value, signal, context);
    const outcome: ToolOutcome = didFail ? failed("tool_failed", text) : { kind: "done", text };
    return {
      outcome,
      ...(seen === undefined ? {} : { seen }),
      ...(change === undefined ? {} : { change }),
    };
  } catch (error) {
    if (signal.aborted) return { outcome: { kind: "cancelled" } };
    return {
      outcome: failed("tool_threw", `${JSON.stringify(tool.name)} failed: ${describe(error)}`),
    };
  }
}

/**
 * Works out what a prepared call would do, before the user is asked. A tool
 * without a preview gives none. A preview that fails, or throws, is the
 * call's failed outcome, and nobody is asked.
 */
export async function previewPreparedCall(
  { tool, value }: PreparedCall,
  signal: AbortSignal,
  context: RunContext = NOTHING_SEEN,
): Promise<
  { readonly ok: true; readonly preview?: Preview } | { readonly ok: false; readonly ran: Ran }
> {
  if (tool.preview === undefined) return { ok: true };
  try {
    const result = await tool.preview(value, signal, context);
    return result.ok
      ? { ok: true, preview: result.preview }
      : { ok: false, ran: { outcome: failed("tool_failed", result.text) } };
  } catch (error) {
    if (signal.aborted) return { ok: false, ran: { outcome: { kind: "cancelled" } } };
    const text = `${JSON.stringify(tool.name)} could not work out what it would do: ${describe(error)}`;
    return { ok: false, ran: { outcome: failed("tool_threw", text) } };
  }
}

/** How a run ended, and what it saw and changed, for its `tool_run_finished`. */
export type Ran = {
  readonly outcome: ToolOutcome;
  readonly seen?: Seen;
  readonly change?: FileChange;
};

/**
 * Prepares and runs one call, for a caller that cannot ask the user: a tool
 * that does not only read is refused, so nothing that writes runs unasked.
 */
export async function runToolCall(
  tools: readonly Tool[],
  call: ToolCallInput,
  signal: AbortSignal,
): Promise<ToolOutcome> {
  const prepared = prepareToolCall(tools, call);
  if (!prepared.ok) return prepared.outcome;
  if (!prepared.call.tool.readOnly) {
    const name = JSON.stringify(prepared.call.tool.name);
    return failed(
      "not_read_only",
      `${name} may not run: it does not only read, and nothing here can ask the user first.`,
    );
  }
  return (await runPreparedCall(prepared.call, signal)).outcome;
}

function refused(outcome: ToolOutcome): { readonly ok: false; readonly outcome: ToolOutcome } {
  return { ok: false, outcome };
}

function noSuchTool(name: string, tools: readonly Tool[]): string {
  const offered =
    tools.length === 0
      ? "No tools are offered."
      : `The tools are: ${tools.map((each) => each.name).join(", ")}.`;
  return `There is no tool named ${JSON.stringify(name)}. ${offered}`;
}

function failed(reason: ToolFailure, text: string): ToolOutcome {
  return { kind: "failed", reason, text };
}

function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
