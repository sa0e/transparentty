/**
 * What the Rules panel shows (ADR-0026): the rules of this run, the file's as
 * `rules_available` listed them and then those Always allow made, each with
 * how many calls it decided; and the rules file as it would be with this
 * run's rules added, to keep them. Read from the log alone; like the other
 * view models this holds facts, and the panel words them.
 */

import type { AgentEvent } from "../../src/core/agent-event.ts";
import type { Rule } from "../../src/core/rules.ts";

export type RuleRow = {
  readonly rule: Rule;
  /** The rules file, or Always allow during this run. */
  readonly from: "file" | "run";
  /** How many calls it decided so far. */
  readonly decided: number;
};

export type RulesView = {
  /** Where the rules file is, relative to the folder, once the run has said. */
  readonly file?: string;
  readonly found: boolean;
  /** The file's rules in its order, then the run's in the order they were made. */
  readonly rows: readonly RuleRow[];
};

export const NO_RULES: RulesView = { found: false, rows: [] };

export function applyRulesEvent(view: RulesView, event: AgentEvent): RulesView {
  switch (event.kind) {
    case "rules_available": {
      const rows = event.rules.map((rule): RuleRow => ({ rule, from: "file", decided: 0 }));
      return { file: event.file, found: event.found, rows };
    }
    case "rule_added":
      return { ...view, rows: [...view.rows, { rule: event.rule, from: "run", decided: 0 }] };
    case "permission_answered": {
      if (event.by !== "rule") return view;
      const rows = view.rows.map((row) =>
        row.rule.id === event.rule ? { ...row, decided: row.decided + 1 } : row,
      );
      return { ...view, rows };
    }
    default:
      return view;
  }
}

/**
 * The rules file as it would be with this run's rules added at its end, one
 * rule to a line, each field in the order the file describes them. Pasted
 * over the file, it keeps this run's rules from the next start on.
 */
export function fileTextOf(rows: readonly RuleRow[]): string {
  if (rows.length === 0) return '{\n  "rules": []\n}\n';
  const lines = rows.map(({ rule }) => `    ${JSON.stringify(inFileOrder(rule))}`);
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
