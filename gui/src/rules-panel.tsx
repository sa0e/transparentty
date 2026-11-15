import { useState } from "react";
import { applyRulesEvent, fileTextOf, NO_RULES, type RuleRow } from "./rules.ts";
import { useSession } from "./session.ts";
import { decidedText, KEEP_RULES_TEXT, ruleMatchText, rulesSummaryText } from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * The rules that decide calls before they wait (ADR-0026): the file's and
 * those Always allow made this run, each with what it matches and how many
 * calls it decided. Once a rule was made this run, the rules file with it
 * added, to copy and keep (the owner's choice). Read-only: rules change in
 * the file, or by Always allow on a call's card.
 */
export function RulesPanel() {
  const { store } = useSession();
  const view = useFold(store, applyRulesEvent, NO_RULES);
  const made = view.rows.some(({ from }) => from === "run");
  return (
    <section className="panel" aria-label="Rules">
      <div className="detail">
        <p className="note">{rulesSummaryText(view)}</p>
        {view.rows.length > 0 && (
          <table className="rules">
            <tbody>
              {view.rows.map((row) => (
                <RuleEntry key={row.rule.id} row={row} />
              ))}
            </tbody>
          </table>
        )}
        {made && <KeepRules text={fileTextOf(view.rows)} />}
      </div>
    </section>
  );
}

/** One rule: its id, its effect, what it matches with a deny rule's reason, where it came from and its use. */
function RuleEntry({ row }: { row: RuleRow }) {
  const { rule, from, decided } = row;
  return (
    <tr className={from}>
      <td className="ruleid">{rule.id}</td>
      <td className={`effect ${rule.effect}`}>{rule.effect}</td>
      {/* Text is always given to React as text, never as markup, so nothing in a rule can run. */}
      <td className="rulematch">
        {ruleMatchText(rule)}
        {rule.reason !== undefined && <span className="reason">{rule.reason}</span>}
      </td>
      <td className="rulefrom">
        {from === "file" ? "file" : "this run"} · {decidedText(decided)}
      </td>
    </tr>
  );
}

/** The rules file with this run's rules added, and a button that copies it. */
function KeepRules({ text }: { text: string }) {
  const [said, setSaid] = useState<string | undefined>();
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setSaid("Copied.");
    } catch {
      setSaid("The browser did not allow copying; select the text instead.");
    }
  }
  return (
    <div className="keeprules">
      <div className="keeprow">
        <p className="note">{KEEP_RULES_TEXT}</p>
        <button type="button" onClick={() => void copy()}>
          Copy
        </button>
      </div>
      {said !== undefined && <p className="note">{said}</p>}
      <pre className="wire">{text}</pre>
    </div>
  );
}
