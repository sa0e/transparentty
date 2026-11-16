// What `probe-resume.ts` sends and how it reads the answers, as pure functions,
// so that a malformed request is caught by a test and not by a billed call.
// Milestone 8, increment 3: the probe of the tools rule (ADR-0027, decision 12).
//
// Increment 2c leaves out reasoning written when other tools were offered, and
// compares the tools sorted by name, on the strength of the provider's guide:
// a reasoning block's signature covers the tools as a set sorted by name. The
// probes ask Anthropic whether that is so, with one real turn that reasons and
// four requests built on it by the program's own wire builder: the same tools,
// the same tools in reverse order, and one tool changed, the way a changed
// setting changes it (`run_command`'s description holds its time limit).

import type { ModelBlock, ModelMessage, ToolOffer } from "../src/core/provider.ts";
import { type EditProbe, PROMPTS, user, type Verdict, verdictOf } from "./probe-edits-plan.ts";
import type { Outcome } from "./probe-plan.ts";

/** The time limit the changed tools describe: another than the program's default of 120 s. */
export const OTHER_COMMAND_SECONDS = 300;

/** A time limit other than the one the program runs with, so the changed tools differ whatever `.env` sets. */
export function otherSeconds(usual: number): number {
  return usual === OTHER_COMMAND_SECONDS ? OTHER_COMMAND_SECONDS - 60 : OTHER_COMMAND_SECONDS;
}

/** Which tools a probe offers: the program's, the same in reverse order, or with `run_command` changed. */
export type ToolSet = "same" | "reordered" | "changed";

export type ResumeProbe = EditProbe & {
  readonly tools: ToolSet;
  /** What the rule predicts: what a probe that asks for the list is told was dropped, or a refusal. */
  readonly expects: { readonly dropped: readonly string[]; readonly refused?: true };
};

/** The four probes of one reply that reasons and answers: the conversation, then one more prompt. */
export function probesOf(first: readonly ModelBlock[]): ResumeProbe[] {
  const messages: readonly ModelMessage[] = [
    user(PROMPTS.first),
    { role: "assistant", blocks: first },
    user(PROMPTS.last),
  ];
  // The reply is the second message; its reasoning is where its thinking blocks stand.
  const reasoning = first.flatMap((block, at) =>
    block.type === "thinking" ? [`messages.1.content.${at}`] : [],
  );
  return [
    {
      id: "R1",
      tools: "same",
      check: "drop_block",
      sends: "the reasoning kept, the same tools",
      asks: "Is nothing dropped when nothing changed? (The control.)",
      messages,
      expects: { dropped: [] },
    },
    {
      id: "R2",
      tools: "reordered",
      check: "drop_block",
      sends: "the reasoning kept, the same tools in reverse order",
      asks: "Does the order of the tools count? Increment 2c compares them sorted by name.",
      messages,
      expects: { dropped: [] },
    },
    {
      id: "R3",
      tools: "changed",
      check: "drop_block",
      sends: "the reasoning kept, run_command's time limit changed",
      asks: "Does one tool's changed description drop the reasoning written before it?",
      messages,
      expects: { dropped: reasoning },
    },
    {
      id: "R4",
      tools: "changed",
      check: "unset",
      sends: "as R3, with nothing set",
      asks: "Is it refused, as the rule assumes of an account that enforces the check?",
      messages,
      expects: { dropped: [], refused: true },
    },
  ];
}

/** The tools a probe offers. */
export function toolsOf(
  set: ToolSet,
  usual: readonly ToolOffer[],
  changed: readonly ToolOffer[],
): readonly ToolOffer[] {
  if (set === "same") return usual;
  if (set === "reordered") return [...usual].reverse();
  return changed;
}

/** The names of the tools whose offers differ between the two lists, in the first list's order. */
export function differing(usual: readonly ToolOffer[], changed: readonly ToolOffer[]): string[] {
  const other = new Map(changed.map((tool) => [tool.name, JSON.stringify(tool)]));
  return usual
    .filter((tool) => other.get(tool.name) !== JSON.stringify(tool))
    .map(({ name }) => name);
}

/** Sets what came back against what the rule predicts: a refusal where it predicts one, else as C3's probes. */
export function resumeVerdictOf(probe: ResumeProbe, outcome: Outcome): Verdict {
  if (probe.expects.refused !== true) return verdictOf(probe, outcome);
  if (outcome.status === 200) {
    return { asPredicted: false, said: "accepted; the rule predicted a refusal" };
  }
  const said = `refused, ${outcome.status} ${outcome.error?.type ?? "?"}: ${outcome.error?.message ?? "no message"}`;
  return { asPredicted: outcome.status === 400, said };
}
