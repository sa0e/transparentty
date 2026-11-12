/**
 * What an interface may ask the harness to do.
 *
 * Events go out and commands come in. A command arrives from another process,
 * so it is untrusted until `parseCommand` has checked it. Its result is not
 * returned to the sender: it shows up as events in the log.
 */

import type { EventId } from "./agent-event.ts";

export type Command =
  | { readonly kind: "prompt"; readonly text: string }
  /** Stop the reply that is being awaited. */
  | { readonly kind: "cancel" };

export type ParsedCommand =
  | { readonly ok: true; readonly command: Command }
  | { readonly ok: false; readonly problem: string };

/** What became of a command: the event that recorded it, or why it was not taken. */
export type CommandOutcome = { readonly accepted: EventId } | { readonly refused: Refusal };

/**
 * Why a command was not taken.
 *
 * - `busy`: a prompt is already being answered. There is no queue yet.
 * - `idle`: there is no reply to stop.
 * - `stopping`: the reply was already asked to stop.
 */
export type Refusal = "busy" | "idle" | "stopping";

export type CommandHandler = (command: Command) => CommandOutcome;

/** Checks a value decoded from JSON against the shape of a command. */
export function parseCommand(value: unknown): ParsedCommand {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, problem: "A command must be a JSON object" };
  }
  const { kind, text } = value as { readonly kind?: unknown; readonly text?: unknown };
  if (kind === "cancel") return { ok: true, command: { kind } };
  if (kind !== "prompt") {
    return { ok: false, problem: `Unknown command kind: ${JSON.stringify(kind) ?? "none"}` };
  }
  if (typeof text !== "string" || text.trim() === "") {
    return { ok: false, problem: 'A prompt command needs a non-empty "text" string' };
  }
  return { ok: true, command: { kind, text } };
}
