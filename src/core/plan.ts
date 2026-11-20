/**
 * The agent's working plan (ADR-0043, decision 8): what `update_plan` takes,
 * shared by the tool and the page that draws it. Pure.
 */

/** The tool the model keeps its plan with. */
export const PLAN_TOOL = "update_plan";

/** What an item of the plan can be; `dropped` keeps a step given up in view (the owner's choice). */
export const PLAN_STATES = ["pending", "in_progress", "done", "dropped"] as const;
export type PlanState = (typeof PLAN_STATES)[number];
export type PlanItem = { readonly text: string; readonly state: PlanState };
