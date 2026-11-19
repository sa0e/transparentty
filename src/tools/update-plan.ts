/**
 * The working plan (ADR-0043, decision 8): the model sends its whole plan for
 * the task, and each call replaces the one before. The plan is the newest
 * call's input, which the log already holds, so the tool keeps nothing and
 * changes nothing: it counts as only reading, and answers with a line of
 * counts.
 */

import type { Tool } from "../core/tool.ts";
import { defineTool } from "./define.ts";
import { s } from "./schema.ts";

/** What an item of the plan can be; `dropped` keeps a step given up in view (the owner's choice). */
export const PLAN_STATES = ["pending", "in_progress", "done", "dropped"] as const;
export type PlanState = (typeof PLAN_STATES)[number];
export type PlanItem = { readonly text: string; readonly state: PlanState };

/** The most items one plan holds. */
const MAX_ITEMS = 50;

export function createUpdatePlan(): Tool {
  return defineTool({
    name: "update_plan",
    description:
      "Keeps your working plan for the task, which the user sees beside your work. Send the whole list " +
      "every time; it replaces the one before. Use it when a task has three steps or more, or the user " +
      "gives several tasks: write the plan before you start, mark an item in_progress when you begin it " +
      "and done as soon as it is finished, and add, change or drop items as you learn more. Keep one item " +
      "in progress at a time. Skip it for a single small task.",
    input: s.object({
      items: s.array(
        s.object({
          text: s.string({ description: "The step, in a few words" }),
          state: s.enum(PLAN_STATES, {
            description: "pending, in_progress, done, or dropped when it is no longer needed",
          }),
        }),
        {
          maxItems: MAX_ITEMS,
          description: "The whole plan, in order; it replaces the one before",
        },
      ),
    }),
    readOnly: true,
    run: async ({ items }) => ({ text: planLine(items), failed: false }),
  });
}

/** What the model reads back: `Plan updated: 1 of 4 done, 1 in progress, 2 pending. In progress: "…".` */
export function planLine(items: readonly PlanItem[]): string {
  if (items.length === 0) return "Plan cleared.";
  const count = (state: PlanState) => items.filter((item) => item.state === state).length;
  const counts = [
    `${count("done")} of ${items.length} done`,
    ...(["in_progress", "pending", "dropped"] as const).flatMap((state) =>
      count(state) === 0 ? [] : [`${count(state)} ${state.replace("_", " ")}`],
    ),
  ].join(", ");
  const active = items.filter((item) => item.state === "in_progress");
  const doing =
    active.length === 0
      ? ""
      : ` In progress: ${active.map(({ text }) => JSON.stringify(text)).join(", ")}.`;
  return `Plan updated: ${counts}.${doing}`;
}
