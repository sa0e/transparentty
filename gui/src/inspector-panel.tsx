import { useMemo } from "react";
import type { ErrorDescription, EventId } from "../../src/core/agent-event.ts";
import { applyHistoryEvent, EMPTY_HISTORY } from "../../src/core/history.ts";
import { inConversation, shownConversation } from "./conversations.ts";
import { applyWireEvent, EMPTY_EXCHANGES, type Exchange } from "./exchanges.ts";
import { LimitPicker, RecordingSwitch, useLimit, useRecording } from "./panel-head.tsx";
import { newestOf } from "./panel-prefs.ts";
import { begunIn, partsOf, recordedNow } from "./recording.ts";
import { useSession } from "./session.ts";
import {
  ARRIVING_TAIL_CHARS,
  addressOf,
  arrivingTailText,
  countOf,
  elapsedOf,
  listGapText,
  olderRowsText,
  requestText,
  responseText,
  STOPPED_HERE_TEXT,
  sizeText,
  tailOf,
} from "./text.ts";
import { useFold } from "./use-fold.ts";

/** A line of the list: an exchange the panel recorded, cut if recording stopped while it arrived, or a gap. */
type Line =
  | { readonly kind: "exchange"; readonly exchange: Exchange; readonly stopped: boolean }
  | {
      readonly kind: "gap";
      readonly from: EventId;
      readonly to: EventId | undefined;
      readonly count: number;
    };

const beganAt = (exchange: Exchange): EventId => exchange.id;

/**
 * Every HTTP exchange with a provider in the conversation the reader chose: a
 * row each, and below them the chosen one in full, the request as it was sent
 * and the response as it arrived. It is what `--wire` prints in the terminal.
 * It draws its newest rows only, and records while its switch is on (ADR-0051).
 */
export function InspectorPanel() {
  const { store, chosenRequest, chooseRequest, chosenConversation } = useSession();
  const { recording, toggle } = useRecording<Exchange>("inspector");
  const [limit, setLimit] = useLimit("inspector");
  const live = recording.on;
  const exchanges = useFold(store, applyWireEvent, EMPTY_EXCHANGES, { live });
  const history = useFold(store, applyHistoryEvent, EMPTY_HISTORY, { live });
  const inIt = inConversation(history, shownConversation(history, chosenConversation));
  const mine = exchanges.list.filter((exchange) => inIt(exchange.call));
  const current = recordedNow(recording, exchanges.list, beganAt);
  const lines = partsOf(recording, current).flatMap((part): Line[] =>
    part.kind === "gap"
      ? [{ ...part, count: part.to === undefined ? 0 : begunIn(part, mine, beganAt) }]
      : part.entries
          .filter((exchange) => inIt(exchange.call))
          .map((exchange) => ({ kind: "exchange", exchange, stopped: part.stopped })),
  );
  const { rows: drawn, older } = newestOf(lines, limit);
  const recorded = lines.flatMap((line) => (line.kind === "exchange" ? [line] : []));
  // The newest exchange is shown until the reader chooses one, here or in the context panel.
  const shown = recorded.find((line) => line.exchange.id === chosenRequest) ?? recorded.at(-1);
  // The last event this drawing took in: where recording stops if the switch is pressed now.
  const upTo = store.lastId();

  return (
    <section className="panel" aria-label="Inspector">
      <header className="head">
        <span className="row">
          <RecordingSwitch on={recording.on} onToggle={() => toggle(upTo, current)} />
          <span className="note">{countOf(recorded.length, "request")}</span>
        </span>
        <LimitPicker panel="inspector" limit={limit} choose={setLimit} />
      </header>
      {lines.length === 0 && <p className="empty pad">No request has been sent yet.</p>}
      {older > 0 && <p className="note pad-x">{olderRowsText(older, "request")}</p>}
      <ul className="rows exchanges">
        {drawn.map((line) =>
          line.kind === "gap" ? (
            <li key={`gap ${line.from}`} className="gap">
              {listGapText(line, line.count, "request", "sent")}
            </li>
          ) : (
            <li key={line.exchange.id}>
              <ExchangeRow
                line={line}
                chosen={line === shown}
                choose={() => chooseRequest(line.exchange.id)}
              />
            </li>
          ),
        )}
      </ul>
      {exchanges.strays > 0 && (
        <p className="note pad">
          {exchanges.strays} wire events name a request the log does not hold. The Events panel
          shows them.
        </p>
      )}
      {shown !== undefined && <ExchangeView exchange={shown.exchange} stopped={shown.stopped} />}
    </section>
  );
}

function ExchangeRow(props: {
  line: { readonly exchange: Exchange; readonly stopped: boolean };
  chosen: boolean;
  choose: () => void;
}) {
  const { exchange, stopped } = props.line;
  const cut = stopped && exchange.end.status === "open";
  return (
    <button type="button" className="rowbutton" aria-pressed={props.chosen} onClick={props.choose}>
      <span>{exchange.id}</span>
      <span>{exchange.request.method}</span>
      <span className="clip">{addressOf(exchange.request.url)}</span>
      <StatusCell exchange={exchange} />
      <span>{sizeText(exchange.characters)}</span>
      <span>{cut ? "cut" : elapsedOf(exchange)}</span>
    </button>
  );
}

function StatusCell({ exchange }: { exchange: Exchange }) {
  const { response, end } = exchange;
  if (response === undefined) {
    return (
      <span className={end.status === "failed" ? "bad" : ""}>
        {end.status === "failed" ? "failed" : "…"}
      </span>
    );
  }
  return (
    <span className={response.status >= 400 || end.status === "failed" ? "bad" : ""}>
      {response.status}
    </span>
  );
}

/**
 * Text is always given to React as text, never as markup, so nothing in a body
 * can run. The request is worked out once; a response still arriving is drawn
 * by its end only, so a long reply does not cost the square of its length.
 */
function ExchangeView({ exchange, stopped }: { exchange: Exchange; stopped: boolean }) {
  const { response, chunks, text, end } = exchange;
  const request = useMemo(() => requestText(exchange.request), [exchange.request]);
  const arriving = end.status === "open" && !stopped;
  const tail = arriving ? tailOf(text, ARRIVING_TAIL_CHARS) : { text, omitted: 0 };
  return (
    <div className="detail">
      <h2>Request {exchange.id}, as sent</h2>
      <pre className="wire">{request}</pre>
      <h2>
        Response, as it arrived
        {chunks > 0 && ` · ${countOf(chunks, "chunk")} · ${sizeText(exchange.characters)}`}
      </h2>
      {tail.omitted > 0 && (
        <p className="note">{arrivingTailText(tail.text.length, text.length)}</p>
      )}
      {response === undefined ? (
        arriving && <p className="note">Nothing has arrived yet.</p>
      ) : (
        <pre className="wire">{responseText(response, tail.text)}</pre>
      )}
      {arriving && response !== undefined && <p className="note">Still arriving…</p>}
      {stopped && end.status === "open" && <p className="note">{STOPPED_HERE_TEXT}</p>}
      {end.status === "failed" && (
        <p className="problem">
          {response === undefined ? "No response: " : "Cut off: "}
          {failureLine(end.error)}
        </p>
      )}
    </div>
  );
}

function failureLine(error: ErrorDescription): string {
  const cause = error.cause === undefined ? "" : ` (${error.cause.name}: ${error.cause.message})`;
  return `${error.name}: ${error.message}${cause}`;
}
