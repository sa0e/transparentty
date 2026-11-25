/**
 * What the Rules panel shows (ADR-0026): the rules of this run, the file's as
 * `rules_available` listed them, then those Always allow made and those each
 * agent took from its profile as `agent_set` recorded it (ADR-0046), each
 * with how many calls it decided; and the rules file as it would be with
 * this run's rules added, to keep them. Read from the log alone; like the
 * other view models this holds facts, and the panel words them.
 */

import type { AgentEvent, EventId } from "../../src/core/agent-event.ts";
import { profileRules, type Rule } from "../../src/core/rules.ts";

export type RuleRow = {
  readonly rule: Rule;
  /** The rules file, Always allow during this run, or an agent's profile. */
  readonly from: "file" | "run" | "profile";
  /** How many calls it decided so far. */
  readonly decided: number;
};

export type RulesView = {
  /** Where the rules file is, relative to the folder, once the run has said. */
  readonly file?: string;
  readonly found: boolean;
  /** The file's rules in its order, then the run's and the profiles' in the order they came. */
  readonly rows: readonly RuleRow[];
  /**
   * The conversations a boss started, whose own profiles give only their deny
   * rules (ADR-0046, decision 2). The boss's rules they work under are its own
   * rows already, which count the calls they decide for its subagents too.
   */
  readonly subagents: ReadonlySet<EventId>;
};

export const NO_RULES: RulesView = { found: false, rows: [], subagents: new Set() };

export function applyRulesEvent(view: RulesView, event: AgentEvent): RulesView {
  switch (event.kind) {
    case "rules_available": {
      // Recorded again in a run when a limit is saved (ADR-0049, decision 4): the run's and the
      // profiles' rules stay, and a rule of the file keeps the calls it decided.
      const rows = event.rules.map(
        (rule): RuleRow => ({ rule, from: "file", decided: decidedBy(view.rows, rule) }),
      );
      const others = view.rows.filter(({ from }) => from !== "file");
      return { ...view, file: event.file, found: event.found, rows: [...rows, ...others] };
    }
    case "session_started":
      // A run of the session begins: one opened again keeps no rule Always allow made in its last
      // run, and every count starts again. At a new session's start there is nothing to drop.
      return {
        ...view,
        rows: view.rows
          .filter(({ from }) => from !== "run")
          .map((row) => (row.decided === 0 ? row : { ...row, decided: 0 })),
      };
    case "rule_added":
      return { ...view, rows: [...view.rows, { rule: event.rule, from: "run", decided: 0 }] };
    case "conversation_started":
      if (event.boss === undefined) return view;
      return { ...view, subagents: new Set(view.subagents).add(event.id) };
    case "agent_set": {
      // Two agents of one profile share its rules; one started after the profile changed adds the change.
      const subagent = event.parent !== undefined && view.subagents.has(event.parent);
      const added = profileRules(event.agent, subagent)
        .filter(
          ({ id, effect }) =>
            !view.rows.some(
              ({ from, rule }) => from === "profile" && rule.id === id && rule.effect === effect,
            ),
        )
        .map((rule): RuleRow => ({ rule, from: "profile", decided: 0 }));
      return added.length === 0 ? view : { ...view, rows: [...view.rows, ...added] };
    }
    case "permission_answered": {
      if (event.by !== "rule") return view;
      // A profile's rule may stand twice, allow and deny, when the profile changed between two starts.
      const rows = view.rows.map((row) =>
        row.rule.id === event.rule && row.rule.effect === event.answer
          ? { ...row, decided: row.decided + 1 }
          : row,
      );
      return { ...view, rows };
    }
    default:
      return view;
  }
}

/** How many calls the file's rule of this id and effect decided so far, or 0. */
function decidedBy(rows: readonly RuleRow[], { id, effect }: Rule): number {
  const row = rows.find(
    ({ from, rule }) => from === "file" && rule.id === id && rule.effect === effect,
  );
  return row?.decided ?? 0;
}

/**
 * The rules file as it would be with this run's rules added at its end, one
 * rule to a line, each field in the order the file describes them. Pasted
 * over the file, it keeps this run's rules from the next start on. A
 * profile's rules are kept in the profile, and left out.
 */
export function fileTextOf(rows: readonly RuleRow[]): string {
  const inFile = rows.filter(({ from }) => from !== "profile");
  if (inFile.length === 0) return '{\n  "rules": []\n}\n';
  const lines = inFile.map(({ rule }) => `    ${JSON.stringify(inFileOrder(rule))}`);
  return `{\n  "rules": [\n${lines.join(",\n")}\n  ]\n}\n`;
}

function inFileOrder({ id, effect, tool, path, command, reason }: Rule): Rule {
  return {
    id,
    effect,
    ...(tool === undefined ? {} : { tool }),
    ...(path === undefined ? {} : { path }),
    ...(command === undefined ? {} : { command }),
    ...(reason === undefined ? {} : { reason }),
  };
}
