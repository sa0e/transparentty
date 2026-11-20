import { type CSSProperties, Fragment, useState } from "react";
import { applyModelsEvent, listedModel, NO_MODEL_LISTS } from "../../src/core/models.ts";
import { applyTotalsEvent, EMPTY_TOTALS_STATE } from "../../src/core/totals.ts";
import { applyContextEvent, EMPTY_CONTEXTS } from "./context.ts";
import { inConversation, shownConversation } from "./conversations.ts";
import { answererOf, applyDeskEvent, deskOf, EMPTY_DESK_VIEW } from "./desk.ts";
import {
  applyArrivalEvent,
  arrivingOf,
  type Fill,
  fillOf,
  NO_ARRIVALS,
  type Part,
  rateOf,
} from "./fill.ts";
import { useSession } from "./session.ts";
import {
  arrivingText,
  FILL_LABEL,
  FREE_TEXT,
  KEPT_TEXT,
  NOTHING_IN_CONTEXT_TEXT,
  partDetailText,
  partLabelText,
  partShareText,
  rateText,
  tokensShortText,
  usedOfText,
  usedText,
} from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * The Context panel (ADR-0047): how full the chosen agent's window will be
 * with its next request, as one bar and a row for each part, in tokens
 * reckoned from characters; and, while a reply arrives, what it adds.
 * Context-old, beside it, still shows the desk item by item.
 */
export function FillPanel() {
  const { store, chosenConversation } = useSession();
  const view = useFold(store, applyDeskEvent, EMPTY_DESK_VIEW);
  const contexts = useFold(store, applyContextEvent, EMPTY_CONTEXTS);
  const totals = useFold(store, applyTotalsEvent, EMPTY_TOTALS_STATE);
  const lists = useFold(store, applyModelsEvent, NO_MODEL_LISTS);
  const arrivals = useFold(store, applyArrivalEvent, NO_ARRIVALS);
  const [open, setOpen] = useState(false);

  const conversation = shownConversation(view.history, chosenConversation);
  const desk = deskOf(view, conversation);
  if (desk === undefined || desk.items + desk.off.length === 0) {
    return (
      <section className="panel" aria-label={FILL_LABEL}>
        <p className="empty pad">{NOTHING_IN_CONTEXT_TEXT}</p>
      </section>
    );
  }
  const inIt = inConversation(view.history, conversation);
  const offer = answererOf(view, conversation);
  const listed = offer === undefined ? undefined : listedModel(lists, offer.name, offer.model);
  const rate = rateOf(totals, contexts, inIt);
  const arriving = arrivingOf(arrivals, totals, inIt);
  const fill = fillOf(desk, rate, listed?.inputLimit, arriving);
  const { window, kept, free } = fill;

  return (
    <section className="panel" aria-label={FILL_LABEL}>
      <div className="fill">
        <p className="fillhead">
          <span className="used">{usedText(fill)}</span>
          <span className="note">{usedOfText(fill, offer?.model)}</span>
        </p>
        {window !== undefined && <Bar fill={fill} window={window} />}
        <ul className="parts">
          {fill.parts.map((part) =>
            part.kind === "messages" ? (
              <Fragment key={part.kind}>
                <li>
                  <Row part={part} window={window} open={open} onToggle={() => setOpen(!open)} />
                </li>
                {open &&
                  fill.messages.map((pile) => (
                    <li key={pile.kind} className="inner">
                      <Row part={pile} window={window} />
                    </li>
                  ))}
              </Fragment>
            ) : (
              <li key={part.kind}>
                <Row part={part} window={window} />
              </li>
            ),
          )}
        </ul>
        {kept !== undefined && free !== undefined && window !== undefined && (
          <ul className="parts">
            <li>
              <Room className="kind-kept" label={KEPT_TEXT} tokens={kept} window={window} />
            </li>
            <li>
              <Room className="kind-free" label={FREE_TEXT} tokens={free} window={window} />
            </li>
          </ul>
        )}
        {fill.off.count > 0 && (
          <ul className="parts">
            <li>
              <Row part={fill.off} window={undefined} />
            </li>
          </ul>
        )}
        {arriving !== undefined && <p className="live">{arrivingText(arriving)}</p>}
        <p className="note">{rateText(rate)}</p>
      </div>
    </section>
  );
}

/** The window as one bar: each part as wide as its share, the free space, then relief's room. */
function Bar({ fill, window }: { fill: Fill; window: number }) {
  const segments = [
    ...fill.parts.map(({ kind, tokens }) => [`kind-${kind}`, tokens] as const),
    ["kind-free", fill.free ?? 0] as const,
    ["kind-kept", fill.kept ?? 0] as const,
  ];
  return (
    <div className="meter" aria-hidden="true">
      {segments.map(([kind, tokens]) => (
        // The share is a number, so it is set as a property the stylesheet uses for the width.
        <span key={kind} className={kind} style={{ "--share": tokens / window } as CSSProperties} />
      ))}
    </div>
  );
}

/** A part's row: its colour, its name, its tokens and its share. The messages' row opens. */
function Row(props: {
  part: Part<string>;
  window: number | undefined;
  open?: boolean;
  onToggle?: () => void;
}) {
  const { part, window, open, onToggle } = props;
  const cells = (
    <>
      <span className="swatch" />
      <span className="name">
        {onToggle === undefined ? "" : open ? "▾ " : "▸ "}
        {partLabelText(part)}
      </span>
      <span>~{tokensShortText(part.tokens)}</span>
      <span>{partShareText(part.tokens, window)}</span>
    </>
  );
  const className = `part kind-${part.kind}`;
  return onToggle === undefined ? (
    <div className={className} title={partDetailText(part)}>
      {cells}
    </div>
  ) : (
    <button
      type="button"
      className={className}
      title={partDetailText(part)}
      aria-expanded={open}
      onClick={onToggle}
    >
      {cells}
    </button>
  );
}

/** A row of room: what relief keeps free below the window, and what is left. */
function Room(props: { className: string; label: string; tokens: number; window: number }) {
  return (
    <div className={`part ${props.className}`}>
      <span className="swatch" />
      <span className="name">{props.label}</span>
      <span>{tokensShortText(props.tokens)}</span>
      <span>{partShareText(props.tokens, props.window)}</span>
    </div>
  );
}
