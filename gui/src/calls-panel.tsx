import { useContext } from "react";
import { applyHistoryEvent, EMPTY_HISTORY } from "../../src/core/history.ts";
import { type CallRow, callRowsOf } from "./call-feed.ts";
import { applyCallsEvent, NO_CALLS } from "./calls.ts";
import { shownConversation } from "./conversations.ts";
import { useSession } from "./session.ts";
import { ShowPanelContext } from "./show-panel.ts";
import {
  agentIdText,
  agentNameText,
  CALL_COLUMNS,
  CALLS_LABEL,
  calledByText,
  callWhatText,
  deciderText,
  endedText,
  NO_CALLS_TEXT,
  SHOW_CALL_TEXT,
  secondsClock,
} from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * Every tool call any agent in this session asked for, one row each, newest
 * first: when the agent took it up, which agent, the tool and what it names,
 * who decided it, and how it ended; its whole input when the pointer rests on
 * what it names. Like Events it shows the whole session;
 * the rows of the agent chosen in the Session panel are marked. A click on a
 * row shows its call where it was made: it chooses the agent whose reply
 * asked for it, brings the Agent panel to the front, and marks the call there
 * and the row here until something else is chosen.
 */
export function CallsPanel() {
  const { store, chosenConversation, chosenCall, chooseCall } = useSession();
  const showPanel = useContext(ShowPanelContext);
  const history = useFold(store, applyHistoryEvent, EMPTY_HISTORY);
  const calls = useFold(store, applyCallsEvent, NO_CALLS);
  const rows = callRowsOf(history, calls);
  const chosen = shownConversation(history, chosenConversation);

  function show(row: CallRow): void {
    chooseCall(row.item, row.conversation);
    showPanel("conversation");
  }

  return (
    <section className="panel" aria-label={CALLS_LABEL}>
      {rows.length === 0 ? (
        <p className="empty pad">{NO_CALLS_TEXT}</p>
      ) : (
        <div className="feed">
          <table>
            <thead>
              <tr>
                {CALL_COLUMNS.map((column) => (
                  <th key={column} scope="col">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const what = callWhatText(row);
                const mine = row.conversation !== undefined && row.conversation === chosen;
                const picked = row.item === chosenCall?.item;
                return (
                  // The button in the Tool cell is the keyboard's way in; its click reaches the row's.
                  <tr
                    key={row.item}
                    className={`${row.end}${mine ? " mine" : ""}${picked ? " chosen" : ""}`}
                    onClick={() => show(row)}
                  >
                    <td>{row.at === undefined ? "" : secondsClock(row.at)}</td>
                    <td title={calledByText(row)}>
                      {row.conversation !== undefined && (
                        <span className="agent">
                          <span className="name">{agentNameText(row)}</span>
                          <span className="id">({agentIdText(row.conversation)})</span>
                        </span>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="go"
                        aria-pressed={picked}
                        title={SHOW_CALL_TEXT}
                      >
                        {row.name}
                      </button>
                    </td>
                    <td className="what" title={row.input}>
                      {what}
                    </td>
                    <td>{deciderText(row)}</td>
                    <td>{endedText(row)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
