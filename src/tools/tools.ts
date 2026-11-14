import type { Tool } from "../core/tool.ts";
import { createClock } from "./clock.ts";
import type { Folder } from "./folder.ts";
import { createReadFile } from "./read-file.ts";
import { createTimer } from "./timer.ts";

/**
 * What the tools need from outside: the time, a wait that a stop ends early,
 * the folder the file tools work in, and the most characters one of their
 * results holds.
 */
export type ToolNeeds = {
  readonly now: () => Date;
  readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly folder: Folder;
  readonly resultChars: number;
};

/** Every tool the run offers, in the order offered. `main.ts` wires them in with the loop. */
export function createTools({ now, wait, folder, resultChars }: ToolNeeds): readonly Tool[] {
  return [createClock(now), createTimer(wait), createReadFile(folder, resultChars)];
}
