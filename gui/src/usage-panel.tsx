import type { CSSProperties } from "react";
import { applyHistoryEvent, EMPTY_HISTORY } from "../../src/core/history.ts";
import { applyModelsEvent, NO_MODEL_LISTS } from "../../src/core/models.ts";
import { applyTotalsEvent, EMPTY_TOTALS_STATE } from "../../src/core/totals.ts";
import { rowsOf, shownConversation } from "./conversations.ts";
import { useSession } from "./session.ts";
import {
  agentIdText,
  agentNameText,
  CHOOSE_AGENT_TEXT,
  cacheCellText,
  contextTitle,
  inText,
  NO_REQUEST_TEXT,
  numberText,
  SESSION_ROW_TEXT,
  shareText,
  sideTokensText,
  sideWorkTitle,
  totalsText,
  USAGE_COLUMNS,
  USAGE_LABEL,
  unlimitedText,
  unlimitedTitle,
} from "./text.ts";
import {
  applySideWorkEvent,
  NEAR_FULL,
  NO_SIDE_WORK,
  sessionUsageOf,
  type UsageCounts,
  type UsageRow,
  usageRowsOf,
} from "./usage.ts";
import { useFold } from "./use-fold.ts";

/**
 * The Usage panel (ADR-0036): a row for each agent of the session, in the
 * Session panel's order, and the session's sums last. An agent's context is
 * what its newest counted request held, as a bar and a share of its model's
 * limit. A click on a row chooses that agent, as the Session panel does.
 */
export function UsagePanel() {
  const { store, chosenConversation, chooseConversation } = useSession();
  const history = useFold(store, applyHistoryEvent, EMPTY_HISTORY);
  const totals = useFold(store, applyTotalsEvent, EMPTY_TOTALS_STATE);
  const lists = useFold(store, applyModelsEvent, NO_MODEL_LISTS);
  const work = useFold(store, applySideWorkEvent, NO_SIDE_WORK);
  const rows = usageRowsOf(rowsOf(history), totals, lists, work);
  const chosen = shownConversation(history, chosenConversation);

  return (
    <section className="panel" aria-label={USAGE_LABEL}>
      <div className="feed usage">
        <table>
          <thead>
            <tr>
              {USAGE_COLUMNS.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const { id } = row.agent;
              const mine = id === chosen;
              return (
                // The button in the Agent cell is the keyboard's way in; its click reaches the row's.
                <tr
                  key={id}
                  className={mine ? "mine" : undefined}
                  onClick={() => chooseConversation(id)}
                >
                  <td>
                    <button
                      type="button"
                      className="go"
                      aria-pressed={mine}
                      title={CHOOSE_AGENT_TEXT}
                    >
                      <span className="agent">
                        <span className="name">{agentNameText(row.agent)}</span>
                        <span className="id">({agentIdText(id)})</span>
                      </span>
                    </button>
                  </td>
                  <ContextCell row={row} />
                  <Counts counts={row} />
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="total">
              <td>{SESSION_ROW_TEXT}</td>
              <td />
              <Counts counts={sessionUsageOf(totals, work)} />
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

/** A bar and the share of the limit; the counts when the pointer rests on it. */
function ContextCell({ row }: { row: UsageRow }) {
  const { held, limit, native } = row;
  if (held === undefined) return <td className="note">{NO_REQUEST_TEXT}</td>;
  if (limit === undefined) {
    return (
      <td className="note" title={unlimitedTitle(held, row.agent.answerer?.model)}>
        {unlimitedText(held)}
      </td>
    );
  }
  const share = Math.min(held / limit, 1);
  return (
    <td title={contextTitle(held, limit, native)}>
      <span className={share > NEAR_FULL ? "gauge near" : "gauge"}>
        {/* The share is a number, so it is set as a property the stylesheet uses for the width. */}
        <span className="share" style={{ "--share": share } as CSSProperties} />
      </span>
      {shareText(held, limit)}
    </td>
  );
}

/** The cells every row has: requests, tokens in and out, the cache, and what rationing and summaries did. */
function Counts({ counts }: { counts: UsageCounts }) {
  const { totals, side, rationed, summarized, relieved } = counts;
  return (
    <>
      <td>{numberText(totals.requests)}</td>
      <td title={totalsText(totals)}>{inText(totals)}</td>
      <td>{numberText(totals.generated)}</td>
      <td>{cacheCellText(totals)}</td>
      <td title={sideWorkTitle(rationed, summarized, side, relieved)}>
        {rationed} · {summarized + relieved}
      </td>
      <td>{sideTokensText(side)}</td>
    </>
  );
}
