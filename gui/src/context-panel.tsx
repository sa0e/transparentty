import { useState } from "react";
import type { EventId } from "../../src/core/agent-event.ts";
import { applyHistoryEvent, EMPTY_HISTORY } from "../../src/core/history.ts";
import {
  applyContextEvent,
  contextOf,
  EMPTY_CONTEXTS,
  placeOf,
  type SentContext,
} from "./context.ts";
import { inConversation, shownConversation } from "./conversations.ts";
import { DeskView } from "./desk-view.tsx";
import { useSession } from "./session.ts";
import { clock, countOf, firstLine, inputTokensText, itemLabel, sizeText } from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * What the model is given. With no request chosen it shows the desk: what the
 * next request will hold. With one chosen, here or in another panel, it shows
 * what that request held, read back from its bytes: the settings it carried
 * and every item, with its size.
 */
export function ContextPanel() {
  const { store, chosenRequest, chooseRequest, chosenConversation } = useSession();
  const all = useFold(store, applyContextEvent, EMPTY_CONTEXTS);
  const history = useFold(store, applyHistoryEvent, EMPTY_HISTORY);
  // Only the requests of the conversation the reader chose, so Previous and Next stay in it.
  const inIt = inConversation(history, shownConversation(history, chosenConversation));
  const contexts = { ...all, list: all.list.filter((context) => inIt(context.call)) };
  const newest = contexts.list.at(-1);

  // With no request chosen the panel stands at the desk: what will be sent next.
  if (chosenRequest === undefined) {
    return (
      <section className="panel" aria-label="Context">
        <header className="head">
          <span>
            The desk<span className="note"> · what the next request will hold</span>
          </span>
          <Steps
            choose={chooseRequest}
            previous={newest?.request}
            next={undefined}
            newest={newest?.request}
            atDesk
          />
        </header>
        <DeskView lastUsage={contexts.list.findLast(({ usage }) => usage !== undefined)?.usage} />
      </section>
    );
  }

  const shown = contextOf(contexts, chosenRequest);
  if (shown === undefined) {
    return (
      <section className="panel" aria-label="Context">
        <header className="head">
          <span>Request {chosenRequest}</span>
          <Steps
            choose={chooseRequest}
            previous={newest?.request}
            next={undefined}
            newest={newest?.request}
          />
        </header>
        <p className="empty pad">
          The log holds no outline of request {chosenRequest}. The Inspector shows it as it was
          sent.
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
        <Steps
          choose={chooseRequest}
          previous={place.previous}
          next={place.next}
          newest={newest?.request}
          atNewest={shown === newest}
        />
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

/**
 * The buttons that move along the requests that were sent, and on to the
 * desk, which stands after the newest of them. `next` is `undefined` at the
 * newest request, where the next step is the desk.
 */
function Steps(props: {
  choose: (request: EventId | undefined) => void;
  previous: EventId | undefined;
  next: EventId | undefined;
  newest: EventId | undefined;
  atNewest?: boolean;
  atDesk?: boolean;
}) {
  const { choose, previous, next, atDesk = false } = props;
  return (
    <span className="row">
      <button type="button" disabled={previous === undefined} onClick={() => choose(previous)}>
        Previous
      </button>
      <button type="button" disabled={atDesk} onClick={() => choose(next)}>
        Next
      </button>
      <button
        type="button"
        className="toggle"
        aria-pressed={props.atNewest === true}
        disabled={props.newest === undefined}
        onClick={() => choose(props.newest)}
      >
        Newest
      </button>
      <button
        type="button"
        className="toggle"
        aria-pressed={atDesk}
        onClick={() => choose(undefined)}
      >
        Desk
      </button>
    </span>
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
          : countedText(inputTokensText(usage))}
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

/** What the provider said it counted for a whole request, or that it counted nothing. */
function countedText(counted: string | undefined): string {
  return counted === undefined
    ? "The provider did not count this request's tokens."
    : `The provider counted ${counted} for the whole request, reported with the reply.`;
}
