import { useContext } from "react";
import type { EventId } from "../../src/core/agent-event.ts";
import { applyHistoryEvent, EMPTY_HISTORY } from "../../src/core/history.ts";
import { type CallRow, callRowsOf } from "./call-feed.ts";
import { applyCallsEvent, NO_CALLS } from "./calls.ts";
import { shownConversation } from "./conversations.ts";
import { LimitPicker, RecordingSwitch, useLimit, useRecording } from "./panel-head.tsx";
import { firstOf } from "./panel-prefs.ts";
import { begunIn, partsOf, recordedNow } from "./recording.ts";
import { useSession } from "./session.ts";
import { ShowPanelContext } from "./show-panel.ts";
import {
  agentIdText,
  agentNameText,
  CALL_COLUMNS,
  CALLS_LABEL,
  calledByText,
  callWhatText,
  countOf,
  deciderText,
  endedText,
  listGapText,
  NO_CALLS_TEXT,
  olderRowsText,
  SHOW_CALL_TEXT,
  STOPPED_CALL_TEXT,
  secondsClock,
} from "./text.ts";
import { useFold } from "./use-fold.ts";

/** A line of the table: a call the panel recorded, or a stretch it did not. */
type Line =
  | { readonly kind: "call"; readonly row: CallRow; readonly stopped: boolean }
  | {
      readonly kind: "gap";
      readonly from: EventId;
      readonly to: EventId | undefined;
      readonly count: number;
    };

const beganAt = (row: CallRow): EventId => row.item;

/**
 * Every tool call any agent in this session asked for, one row each, newest
 * first: when the agent took it up, which agent, the tool and what it names,
 * who decided it, and how it ended; its whole input when the pointer rests on
 * what it names. Like Events it shows the whole session;
 * the rows of the agent chosen in the Session panel are marked. A click on a
 * row shows its call where it was made: it chooses the agent whose reply
 * asked for it, brings the Agent panel to the front, and marks the call there
 * and the row here until something else is chosen. It draws its newest rows
 * only, and records while its switch is on (ADR-0051).
 */
export function CallsPanel() {
  const { store, chosenConversation, chosenCall, chooseCall } = useSession();
  const showPanel = useContext(ShowPanelContext);
  const { recording, toggle } = useRecording<CallRow>("calls");
  const [limit, setLimit] = useLimit("calls");
  const live = recording.on;
  const history = useFold(store, applyHistoryEvent, EMPTY_HISTORY, { live });
  const calls = useFold(store, applyCallsEvent, NO_CALLS, { live });
  const rows = callRowsOf(history, calls);
  const chosen = shownConversation(history, chosenConversation);
  const current = recordedNow(recording, rows, beganAt);
  // Newest first: the stretch recording now, then the ones before it, each with the gap before it.
  const lines = [...partsOf(recording, current)]
    .reverse()
    .flatMap((part): Line[] =>
      part.kind === "gap"
        ? [{ ...part, count: part.to === undefined ? 0 : begunIn(part, rows, beganAt) }]
        : part.entries.map((row) => ({ kind: "call", row, stopped: part.stopped })),
    );
  const { rows: drawn, older } = firstOf(lines, limit);
  const recorded = lines.filter((line) => line.kind === "call").length;
  // The last event this drawing took in: where recording stops if the switch is pressed now.
  const upTo = store.lastId();

  function show(row: CallRow): void {
    chooseCall(row.item, row.conversation);
    showPanel("conversation");
  }

  return (
    <section className="panel" aria-label={CALLS_LABEL}>
      <header className="head">
        <span className="row">
          <RecordingSwitch on={recording.on} onToggle={() => toggle(upTo, current)} />
          <span className="note">{countOf(recorded, "call")}</span>
        </span>
        <LimitPicker panel="calls" limit={limit} choose={setLimit} />
      </header>
      {lines.length === 0 ? (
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
              {drawn.map((line) => {
                if (line.kind === "gap") {
                  return (
                    <tr key={`gap ${line.from}`} className="gap">
                      <td colSpan={CALL_COLUMNS.length}>
                        {listGapText(line, line.count, "call", "made")}
                      </td>
                    </tr>
                  );
                }
                const { row, stopped } = line;
                const what = callWhatText(row);
                const mine = row.conversation !== undefined && row.conversation === chosen;
                const picked = row.item === chosenCall?.item;
                const cut = stopped && ["running", "waiting", "pending"].includes(row.end);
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
                    <td>{cut ? STOPPED_CALL_TEXT : endedText(row)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {older > 0 && <p className="note pad-x">{olderRowsText(older, "call")}</p>}
        </div>
      )}
    </section>
  );
}
