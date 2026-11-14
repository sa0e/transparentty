import type { Tool } from "../core/tool.ts";
import { createClock } from "./clock.ts";
import { createTimer } from "./timer.ts";

/** What the tools need from outside: the time, and a wait that a stop ends early. */
export type ToolNeeds = {
  readonly now: () => Date;
  readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
};

/** Milestone 5's tools, which touch nothing. `main.ts` wires them in with the loop. */
export function createTools({ now, wait }: ToolNeeds): readonly Tool[] {
  return [createClock(now), createTimer(wait)];
}
