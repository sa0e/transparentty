/**
 * Relief for a context that nears the model's window during a turn
 * (ADR-0044): where the ceiling stands, how full a request is reckoned to
 * be, and how much a reply may ask for in the room left. Pure.
 */

import type { ModelBlock, ModelMessage, ToolOffer } from "./provider.ts";

/** The least room kept free below a window, opencode's, itself never more than half the window (ADR-0044, decision 4). */
export const ROOM_TOKENS = 16_000;
/** The share of a window kept free, when it is more than `ROOM_TOKENS`. */
export const ROOM_SHARE = 0.15;
/** Characters reckoned to a token where nothing counted them; few, so the reckoning errs high. A guess. */
export const CHARS_PER_TOKEN = 3;
/** The least a request asks a reply for, however little room is left: below it, the window refuses or cuts. */
export const LEAST_OUTPUT = 1024;

/** The tokens past which relief is due: the window less the larger of 15% and 16,000, that never more than half. */
export function ceilingOf(window: number): number {
  const room = Math.max(
    Math.round(window * ROOM_SHARE),
    Math.min(ROOM_TOKENS, Math.floor(window / 2)),
  );
  return window - room;
}

/** Characters reckoned as tokens, rounded up. */
export function tokensOf(characters: number): number {
  return Math.ceil(characters / CHARS_PER_TOKEN);
}

/** A block as far as its size goes: a request's, or the history's. */
type Carried = {
  readonly type: string;
  readonly text?: string;
  readonly name?: string;
  readonly input?: string;
};

/** How many characters a block carries, as a request sends it: its text, or a call's name and input. */
export function charactersOf(block: Carried): number {
  const call =
    block.type === "tool_call" ? (block.name?.length ?? 0) + (block.input?.length ?? 0) : 0;
  return (block.text?.length ?? 0) + call;
}

/** The messages with a text added at the end of the last, as the summary call sends `relief.md` after the newest results. */
export function withAfter(messages: readonly ModelMessage[], text: string): ModelMessage[] {
  const added: ModelBlock = { type: "text", text };
  const last = messages.at(-1);
  if (last === undefined) return [{ role: "user", blocks: [added] }];
  return [...messages.slice(0, -1), { ...last, blocks: [...last.blocks, added] }];
}

/** A whole request reckoned from its characters: the system prompt, the tools offered, every message. */
export function reckonRequest(
  system: readonly string[],
  tools: readonly ToolOffer[],
  messages: readonly ModelMessage[],
): number {
  const told = system.reduce((sum, text) => sum + text.length, 0);
  const offered = tools.reduce((sum, tool) => sum + JSON.stringify(tool).length, 0);
  const said = messages.reduce(
    (sum, { blocks }) => sum + blocks.reduce((inner, block) => inner + charactersOf(block), 0),
    0,
  );
  return tokensOf(told + offered + said);
}

/**
 * What a reply may ask for: its limit, or the room the window has left,
 * whichever is less, never below `LEAST_OUTPUT`. Without a window, the limit.
 */
export function fittedOutput(limit: number, window: number | undefined, held: number): number {
  if (window === undefined) return limit;
  return Math.min(limit, Math.max(window - held, LEAST_OUTPUT));
}
