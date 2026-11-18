/**
 * The tool a boss speaks to one of its subagents again with (ADR-0039,
 * increment 3): the subagent's number, as its `delegate` result named it,
 * and a new prompt. The subagent keeps everything it was told and did. As
 * with `delegate`, the turn sends the prompt and waits, through the run's
 * `message`, and the tool only says what to send and what came of it.
 */

import type { Tool } from "../core/tool.ts";
import { defineTool } from "./define.ts";
import { resultOf } from "./delegate.ts";
import { s } from "./schema.ts";

export function createMessageSubagent(): Tool {
  return defineTool({
    name: "message_subagent",
    description:
      "Sends one of your subagents a new prompt and waits for its reply. It keeps everything it was told and " +
      "did, so you can correct it, ask it for more, or give it its next task. Name it by the number its " +
      "delegate result gave. Its reply comes back as this call's result, as from delegate.",
    input: s.object({
      subagent: s.integer({
        minimum: 1,
        description: "The subagent's number, as its delegate result named it",
      }),
      text: s.string({ description: "What to tell it: it reads this as its next prompt" }),
    }),
    readOnly: true,
    delegates: true,
    run: async ({ subagent, text }, _signal, { message }) => {
      if (message === undefined) {
        return { text: "Only an agent the user started can speak to subagents.", failed: true };
      }
      if (text.trim() === "")
        return { text: "The message is empty, so nothing was sent.", failed: true };
      return resultOf(await message(subagent, text), []);
    },
  });
}
