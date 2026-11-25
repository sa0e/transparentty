/**
 * The tool a boss starts a subagent with (ADR-0039): a task, and one of the
 * user's profiles to run it as, listed in the description as they stood
 * when the session's tools were made. The subagent is the turn's to start
 * and to wait on, through the run's `delegate`; the tool only says what to
 * start and what came of it. It changes nothing itself, so it is not asked
 * about first; what the subagent does is.
 */

import type { Delegated, Tool, ToolResult } from "../core/tool.ts";
import { defineTool } from "./define.ts";
import { s } from "./schema.ts";

/** A profile as the description lists it: its name, its purpose, and what it runs on when it says. */
export type ListedProfile = {
  readonly name: string;
  readonly description: string;
  readonly provider?: string;
  readonly model?: string;
};

export function createDelegate(profiles: readonly ListedProfile[]): Tool {
  return defineTool({
    name: "delegate",
    description: descriptionOf(profiles),
    input: s.object({
      task: s.string({
        description:
          "The whole task, with everything the subagent needs: it sees nothing of this conversation",
      }),
      profile: s.optional(
        s.string({ description: "One of the profiles listed; without one, it runs as you do" }),
      ),
    }),
    readOnly: true,
    delegates: true,
    run: async ({ task, profile }, _signal, { delegate }) => {
      if (delegate === undefined) {
        return { text: "Only an agent the user started can start subagents.", failed: true };
      }
      if (task.trim() === "")
        return { text: "The task is empty, so no subagent was started.", failed: true };
      return resultOf(await delegate(task, profile), profiles);
    },
  });
}

function descriptionOf(profiles: readonly ListedProfile[]): string {
  const about =
    "Starts a subagent: another agent, which sees nothing of this conversation, does the task you give it " +
    "with tools of its own, and its last reply comes back to you as this call's result. Calls in one reply " +
    "run side by side, at most four at a time. Give each a task that stands on its own. The user sees " +
    "everything a subagent does. It works under your permissions, which the profile you name can narrow " +
    "but never widen; the user is asked about anything they leave open.";
  if (profiles.length === 0) return `${about} There are no profiles, so it runs as you do.`;
  const lines = profiles.map(({ name, description, provider, model }) => {
    const on = [provider, model].filter((part) => part !== undefined).join(" · ");
    return `- ${name}: ${description}${on === "" ? "" : ` (${on})`}`;
  });
  return `${about} Name a profile to choose what it runs as; without one, it runs as you do:\n${lines.join("\n")}`;
}

/**
 * What the boss reads, from `delegate` or `message_subagent`: a line naming
 * the subagent, then its last reply; or what went wrong.
 */
export function resultOf(delegated: Delegated, profiles: readonly ListedProfile[]): ToolResult {
  const names = profiles.map(({ name }) => name).join(", ");
  const listed = profiles.length === 0 ? "There are no profiles." : `The profiles are: ${names}.`;
  switch (delegated.ended) {
    case "unknown_profile":
      return {
        text: `There is no profile named ${JSON.stringify(delegated.profile)}. ${listed}`,
        failed: true,
      };
    case "unusable_profile":
      return {
        text: `The profile ${JSON.stringify(delegated.profile)} cannot be used: its definition does not fit, or what it runs on is not set up. ${listed}`,
        failed: true,
      };
    case "unknown_subagent":
    case "not_yours": {
      const { subagent, yours } = delegated;
      const own = yours.length === 0 ? "You have started none." : `Yours are: ${yours.join(", ")}.`;
      const what =
        delegated.ended === "unknown_subagent"
          ? `There is no subagent ${subagent}.`
          : `Subagent ${subagent} is not one you started.`;
      return { text: `${what} ${own}`, failed: true };
    }
    case "busy":
      return {
        text: `Subagent ${delegated.subagent} is busy: it is answering a prompt already, perhaps the user's. Try again later.`,
        failed: true,
      };
    case "closed":
      return {
        text: `The user closed subagent ${delegated.subagent} for good: it takes no more prompts. Start another if you still need one.`,
        failed: true,
      };
    default: {
      const { subagent, profile, model, text } = delegated;
      const who = `Subagent ${subagent} (${profile === undefined ? model : `${profile} · ${model}`})`;
      switch (delegated.ended) {
        case "answered":
          return { text: `${who}:\n${text === "" ? "(It wrote nothing.)" : text}`, failed: false };
        case "unfinished":
          return {
            text: `${who} reached its limit of rounds before it finished. It said last:\n${text}`,
            failed: true,
          };
        case "failed":
          return { text: `${who} failed: ${text}`, failed: true };
        case "stopped":
          return { text: `${who} was stopped by the user before it finished.`, failed: true };
      }
    }
  }
}
