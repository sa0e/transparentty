/**
 * An agent's memory tool (ADR-0030, decision 8): it adds a note to the memory
 * of the agent a conversation is answered as, the file its system prompt
 * recorded, and nothing else. It is offered only to a conversation that has a
 * memory, and runs without asking; the run's events are the record of each
 * note. The model never names the file: the run is handed it.
 */

import { appendFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname } from "node:path";
import type { Tool } from "../core/tool.ts";
import { defineTool } from "./define.ts";
import { notAFile } from "./file-check.ts";
import { s } from "./schema.ts";

/** The most a note may hold: a memory is read into every conversation of its agent. */
export const NOTE_CHARS = 2_000;

export function createRemember(): Tool {
  return defineTool({
    name: "remember",
    description:
      "Adds a note to your memory, as the agent this conversation is answered as. Your memory is the last part " +
      "of your system prompt, read when a conversation starts: what you add here is read by your next " +
      "conversations, not this one. Keep a note short and worth keeping: a fact about the user, the project " +
      "or how to work with them, not a summary of this conversation.",
    input: s.object({
      note: s.string({ description: "The note, as you want to read it next time" }),
    }),
    readOnly: false,
    memory: true,
    run: async ({ note }, _signal, { memory }) => {
      if (memory === undefined) {
        return {
          text: "This conversation is not answered as an agent with a memory, so there is nothing to add to.",
          failed: true,
        };
      }
      const text = note.trim();
      if (text === "") return { text: "The note is empty, so nothing was added.", failed: true };
      if (text.length > NOTE_CHARS) {
        return {
          text: `The note holds ${text.length} characters, more than ${NOTE_CHARS}; nothing was added. Keep it shorter.`,
          failed: true,
        };
      }
      const kind = existsSync(memory) ? notAFile(statSync(memory), memory) : undefined;
      if (kind !== undefined) return { text: `${kind} Nothing was added.`, failed: true };
      mkdirSync(dirname(memory), { recursive: true, mode: 0o700 });
      appendFileSync(memory, `${text}\n\n`, { mode: 0o600 });
      return {
        text: `Added to your memory, ${memory}. Your next conversations will read it.`,
        failed: false,
      };
    },
  });
}
