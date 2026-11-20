import { useState } from "react";
import { type TryResult, tryRules } from "./connection.ts";
import { applyRulesEvent, fileTextOf, NO_RULES, type RuleRow } from "./rules.ts";
import { useSession } from "./session.ts";
import {
  decidedText,
  happenedText,
  KEEP_RULES_TEXT,
  ruleFromText,
  ruleMatchText,
  rulesSummaryText,
  TRY_HEADING,
  TRY_NOTE,
  triedCallText,
  triedText,
  wouldText,
} from "./text.ts";
import { groupsOf, loosens } from "./try.ts";
import { useFold } from "./use-fold.ts";

/**
 * The rules that decide calls before they wait (ADR-0026): the file's, those
 * Always allow made this run, and those an agent took from its profile
 * (ADR-0046), each with what it matches and how many calls it decided. Once a rule was made this run, the rules file with it
 * added, to copy and keep (the owner's choice). Read-only: rules change in
 * the file, by Always allow on a call's card, or in the Profiles panel. Below, other rules can be
 * tried against this folder's saved calls (ADR-0027, decision 4).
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
                <RuleEntry key={`${row.from} ${row.rule.id} ${row.rule.effect}`} row={row} />
              ))}
            </tbody>
          </table>
        )}
        {made && <KeepRules text={fileTextOf(view.rows)} />}
        <TryRules inForce={fileTextOf(view.rows)} />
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
        {ruleFromText(from)} · {decidedText(decided)}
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

/**
 * Other rules, written as the rules file's text, tried against every saved
 * call of this folder by the agent; the calls they would decide otherwise are
 * listed by session, a call that was stopped and would go through marked.
 * Nothing is saved, and the answer stays until the next Try.
 */
function TryRules({ inForce }: { inForce: string }) {
  const { token } = useSession();
  // Until the reader writes in it, the text follows the rules in force.
  const [written, setWritten] = useState<string>();
  const [result, setResult] = useState<TryResult>();
  const [all, setAll] = useState(false);
  const text = written ?? inForce;

  async function run(): Promise<void> {
    let proposal: unknown;
    try {
      proposal = JSON.parse(text);
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      setResult({ ok: false, problems: [`The text is not JSON: ${why}`] });
      return;
    }
    setResult(await tryRules(token, proposal));
  }

  return (
    <div className="tryrules">
      <p className="heading">{TRY_HEADING}</p>
      <textarea
        aria-label="Rules to try"
        spellCheck={false}
        value={text}
        onChange={(event) => setWritten(event.target.value)}
      />
      <div className="keeprow">
        <button type="button" onClick={() => void run()}>
          Try
        </button>
        <button
          type="button"
          onClick={() => setWritten(undefined)}
          disabled={written === undefined}
        >
          Back to the rules in force
        </button>
      </div>
      <p className="note">{TRY_NOTE}</p>
      {result !== undefined && !result.ok && (
        <ul className="problems">
          {result.problems.map((problem) => (
            <li key={problem} className="problem">
              {problem}
            </li>
          ))}
        </ul>
      )}
      {result?.ok === true && (
        <div className="tried">
          <div className="keeprow">
            <p className="note">{triedText(result.tried)}</p>
            <label className="row">
              <input
                type="checkbox"
                checked={all}
                onChange={(event) => setAll(event.target.checked)}
              />
              Show every call
            </label>
          </div>
          {groupsOf(result.tried, all).map(({ session, title, calls }) => (
            <div key={session}>
              <p className="note" title={session}>
                {title || session}
              </p>
              <table className="triedcalls">
                <tbody>
                  {calls.map((call) => (
                    <tr
                      key={call.item}
                      className={loosens(call) ? "loosens" : call.differs ? "differs" : ""}
                    >
                      <td className="call">{triedCallText(call)}</td>
                      <td>{happenedText(call.happened)}</td>
                      <td>{wouldText(call.now)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
