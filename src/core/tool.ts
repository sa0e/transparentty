/**
 * The port through which the core runs a tool, and the one function that runs
 * a call the model made (ADR-0023, decisions 7 and 9).
 *
 * A tool reaches the core as plain things: what is sent about it, a check of
 * its input, whether it only reads, and a function that runs it. The core
 * never imports the schema builder that makes them. Every way a call can go
 * wrong becomes an outcome the model can read; nothing is thrown.
 */

import type { ToolListing } from "./agent-event.ts";
import type { ToolOffer } from "./provider.ts";
import type { ParsedInput } from "./reply.ts";

/** What a tool's run gives back: the text the model reads, and whether it says the tool failed. */
export type ToolResult = { readonly text: string; readonly failed: boolean };

/** A tool: what a request offers about it (its name, its description, its schema), and how it is run. */
export type Tool = ToolOffer & {
  /** Checks an input from the model; each problem names the field it is about. */
  readonly check: (
    input: unknown,
  ) =>
    | { readonly ok: true; readonly value: unknown }
    | { readonly ok: false; readonly problems: readonly string[] };
  /** Whether it only reads (ADR-0004). Until there is a permission step, nothing else runs. */
  readonly readOnly: boolean;
  /**
   * Runs it on the value its check gave. The signal is the turn's stop. A
   * failure the tool expects is a result marked `failed`; anything it throws
   * is caught by the runner.
   */
  readonly run: (input: unknown, signal: AbortSignal) => Promise<ToolResult>;
};

/** What a request says about each tool: the same list, in the same order, every time. */
export function offersOf(tools: readonly Tool[]): ToolOffer[] {
  return tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
}

/** What the run records about each tool at its start: its offer, and whether it only reads. */
export function listingOf(tools: readonly Tool[]): ToolListing[] {
  return tools.map(({ name, description, inputSchema, readOnly }) => ({
    name,
    description,
    inputSchema,
    readOnly,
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
): Promise<ToolOutcome> {
  if (signal.aborted) return { kind: "cancelled" };
  try {
    const result = await tool.run(value, signal);
    return result.failed ? failed("tool_failed", result.text) : { kind: "done", text: result.text };
  } catch (error) {
    if (signal.aborted) return { kind: "cancelled" };
    return failed("tool_threw", `${JSON.stringify(tool.name)} failed: ${describe(error)}`);
  }
}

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
  return runPreparedCall(prepared.call, signal);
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
