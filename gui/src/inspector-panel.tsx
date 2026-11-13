import type { ErrorDescription } from "../../src/core/agent-event.ts";
import { applyHistoryEvent, EMPTY_HISTORY } from "../../src/core/history.ts";
import { inConversation, shownConversation } from "./conversations.ts";
import { applyWireEvent, EMPTY_EXCHANGES, type Exchange } from "./exchanges.ts";
import { useSession } from "./session.ts";
import { addressOf, elapsedOf, requestText, responseText, sizeText } from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * Every HTTP exchange with a provider in the conversation the reader chose: a
 * row each, and below them the chosen one in full, the request as it was sent
 * and the response as it arrived. It is what `--wire` prints in the terminal.
 */
export function InspectorPanel() {
  const { store, chosenRequest, chooseRequest, chosenConversation } = useSession();
  const exchanges = useFold(store, applyWireEvent, EMPTY_EXCHANGES);
  const history = useFold(store, applyHistoryEvent, EMPTY_HISTORY);
  const inIt = inConversation(history, shownConversation(history, chosenConversation));
  const list = exchanges.list.filter((exchange) => inIt(exchange.call));
  // The newest exchange is shown until the reader chooses one, here or in the context panel.
  const shown = list.find((exchange) => exchange.id === chosenRequest) ?? list.at(-1);

  return (
    <section className="panel" aria-label="Inspector">
      {list.length === 0 && <p className="empty pad">No request has been sent yet.</p>}
      <ul className="rows exchanges">
        {list.map((exchange) => (
          <li key={exchange.id}>
            <button
              type="button"
              className="rowbutton"
              aria-pressed={exchange === shown}
              onClick={() => chooseRequest(exchange.id)}
            >
              <span>{exchange.id}</span>
              <span>{exchange.request.method}</span>
              <span className="clip">{addressOf(exchange.request.url)}</span>
              <StatusCell exchange={exchange} />
              <span>{sizeText(exchange.characters)}</span>
              <span>{elapsedOf(exchange)}</span>
            </button>
          </li>
        ))}
      </ul>
      {exchanges.strays > 0 && (
        <p className="note pad">
          {exchanges.strays} wire events name a request the log does not hold. The Events panel
          shows them.
        </p>
      )}
      {shown !== undefined && <ExchangeView exchange={shown} />}
    </section>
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

/** Text is always given to React as text, never as markup, so nothing in a body can run. */
function ExchangeView({ exchange }: { exchange: Exchange }) {
  const { response, chunks, end } = exchange;
  return (
    <div className="detail">
      <h2>Request {exchange.id}, as sent</h2>
      <pre className="wire">{requestText(exchange.request)}</pre>
      <h2>
        Response, as it arrived
        {chunks.length > 0 && ` · ${chunks.length} chunks · ${sizeText(exchange.characters)}`}
      </h2>
      {response === undefined ? (
        end.status === "open" && <p className="note">Nothing has arrived yet.</p>
      ) : (
        <pre className="wire">{responseText(response, chunks)}</pre>
      )}
      {end.status === "open" && response !== undefined && <p className="note">Still arriving…</p>}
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
