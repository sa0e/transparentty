/**
 * The timer: waits from 1 to 60 seconds and says so (ADR-0023, decision 1).
 * It touches nothing; it is there so that a stop during a run, and two calls
 * in one reply, can be seen.
 */

import type { Tool } from "../core/tool.ts";
import { defineTool } from "./define.ts";
import { s } from "./schema.ts";

/**
 * `wait` settles after `ms` milliseconds, or rejects as soon as the signal is
 * set off; the turns' retries are handed the same one.
 */
export function createTimer(wait: (ms: number, signal: AbortSignal) => Promise<void>): Tool {
  return defineTool({
    name: "timer",
    description:
      "Waits the given number of seconds, then answers. Use it when asked to wait or pause.",
    input: s.object({
      seconds: s.integer({ minimum: 1, maximum: 60, description: "How long to wait, in seconds" }),
    }),
    readOnly: true,
    run: async ({ seconds }, signal) => {
      await wait(seconds * 1000, signal);
      return { text: `Waited ${seconds} ${seconds === 1 ? "second" : "seconds"}.`, failed: false };
    },
  });
}
