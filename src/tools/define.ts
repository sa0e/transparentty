/**
 * Turns a tool written with the schema builder into the plain `Tool` the
 * core takes. The tool's own `run` gets its input typed, as the builder works
 * it out from the definition.
 */

import type { Argument, Target } from "../core/rules.ts";
import type { PreviewResult, RunContext, Tool, ToolResult } from "../core/tool.ts";
import type { Schema } from "./schema.ts";

export type ToolDefinition<T> = {
  readonly name: string;
  readonly description: string;
  /** The input, an object at the top level, as both providers require. */
  readonly input: Schema<T>;
  readonly readOnly: boolean;
  readonly run: (input: T, signal: AbortSignal, context: RunContext) => Promise<ToolResult>;
  /** What the run would do, worked out without doing it; for a tool that does not only read. */
  readonly preview?: (input: T, signal: AbortSignal, context: RunContext) => Promise<PreviewResult>;
  /** The call's main argument, which the rules match, and which kind it is. */
  readonly target?: (input: T) => Promise<Target | undefined>;
  readonly argument?: Argument;
  /** An agent's memory tool (ADR-0030, decision 8). */
  readonly memory?: true;
  /** A tool that starts subagents (ADR-0039, decision 7). */
  readonly delegates?: true;
};

/** @throws {TypeError} if the input is not an object: such a tool could never be offered. */
export function defineTool<T>(definition: ToolDefinition<T>): Tool {
  const { name, description, input, readOnly, run, preview, target, argument, memory, delegates } =
    definition;
  const { type } = input.json;
  if (type !== "object") throw new TypeError(`The input of tool "${name}" must be an object`);
  return {
    name,
    description,
    inputSchema: input.json,
    check: (value) => input.check(value),
    // Checked again here, so the typed `run` never sees an input its check refused,
    // even if a caller skips the core's runner.
    run(value, signal, context) {
      const checked = input.check(value);
      if (!checked.ok) return Promise.reject(new TypeError(checked.problems.join("; ")));
      return run(checked.value, signal, context);
    },
    readOnly,
    ...(preview === undefined
      ? {}
      : {
          preview(value: unknown, signal: AbortSignal, context: RunContext) {
            const checked = input.check(value);
            if (!checked.ok) return Promise.reject(new TypeError(checked.problems.join("; ")));
            return preview(checked.value, signal, context);
          },
        }),
    ...(argument === undefined ? {} : { argument }),
    ...(memory === undefined ? {} : { memory }),
    ...(delegates === undefined ? {} : { delegates }),
    ...(target === undefined
      ? {}
      : {
          target(value: unknown) {
            const checked = input.check(value);
            return checked.ok ? target(checked.value) : Promise.resolve(undefined);
          },
        }),
  };
}
