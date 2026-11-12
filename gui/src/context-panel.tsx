import { useState } from "react";
import {
  applyContextEvent,
  contextOf,
  EMPTY_CONTEXTS,
  placeOf,
  type SentContext,
} from "./context.ts";
import { useSession } from "./session.ts";
import { clock, countOf, firstLine, inputTokensText, itemLabel, sizeText } from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * What the model was given in one request: the settings the request carried,
 * and every item it held, with its size. Read-only. It shows the request the
 * reader chose, here or in the inspector, and the newest until they choose.
 */
export function ContextPanel() {
  const { store, chosenRequest, chooseRequest } = useSession();
  const contexts = useFold(store, applyContextEvent, EMPTY_CONTEXTS);
  const shown = contextOf(contexts, chosenRequest);

  if (shown === undefined) {
    return (
      <section className="panel" aria-label="Context">
        <p className="empty pad">
          {chosenRequest === undefined
            ? "No request has been sent yet."
            : `The log holds no outline of request ${chosenRequest}. The Inspector shows it as it was sent.`}
        </p>
      </section>
    );
  }
  const place = placeOf(contexts, shown);

  return (
    <section className="panel" aria-label="Context">
      <header className="head">
        <span>
          Request {shown.request}
          <span className="note">
            {` · ${place.position} of ${place.total} · ${clock(shown.sentAt)}`}
          </span>
        </span>
        <span className="row">
          <button
            type="button"
            disabled={place.previous === undefined}
            onClick={() => chooseRequest(place.previous)}
          >
            Previous
          </button>
          <button
            type="button"
            disabled={place.next === undefined}
            onClick={() => chooseRequest(place.next)}
          >
            Next
          </button>
          <button
            type="button"
            className="toggle"
            aria-pressed={chosenRequest === undefined}
            onClick={() => chooseRequest(undefined)}
          >
            Newest
          </button>
        </span>
      </header>
      {shown.unread !== undefined && (
        <p className="problem pad">
          The agent could not read this request: {shown.unread} The Inspector shows it as it was
          sent.
        </p>
      )}
      {/* A new key gives the list a fresh state, so no item of another request stays open. */}
      <Held key={shown.request} context={shown} />
    </section>
  );
}

/** The settings and the items of one request, and the chosen item whole. */
function Held({ context }: { context: SentContext }) {
  const { settings, items, characters, usage } = context;
  const [open, setOpen] = useState<number>();
  const whole = open === undefined ? undefined : items[open];

  return (
    <>
      <dl className="settings">
        {settings.map((setting) => (
          <div key={setting.name}>
            <dt>{setting.name}</dt>
            <dd>{setting.value}</dd>
          </div>
        ))}
      </dl>
      <ul className="rows items">
        {items.map((item, index) => (
          // Items have no id yet and never move within a request, so their place is their key.
          // biome-ignore lint/suspicious/noArrayIndexKey: see above.
          <li key={index}>
            <button
              type="button"
              className="rowbutton"
              aria-pressed={index === open}
              onClick={() => setOpen(index === open ? undefined : index)}
            >
              <span>{index + 1}</span>
              <span className="clip">{itemLabel(item)}</span>
              <span className="clip">{firstLine(item.text)}</span>
              <span>{sizeText(item.text.length)}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="note pad">
        {countOf(items.length, "item")}, {countOf(characters, "character")}.{" "}
        {usage === undefined
          ? "The provider reports its own count with the reply; none has arrived for this request."
          : `The provider counted ${inputTokensText(usage)} for the whole request, reported with the reply.`}
      </p>
      {/* Text is always given to React as text, never as markup, so nothing in an item can run. */}
      {whole !== undefined && (
        <div className="detail">
          <h2>
            Item {(open ?? 0) + 1}, {itemLabel(whole)}, as sent
          </h2>
          <pre className="wire">{whole.text}</pre>
        </div>
      )}
    </>
  );
}
