import type { CSSProperties } from "react";
import { applyModelsEvent, NO_MODEL_LISTS } from "../../src/core/models.ts";
import { applyTotalsEvent, EMPTY_TOTALS_STATE } from "../../src/core/totals.ts";
import type { ContentsPart } from "./contents.ts";
import { applyContextEvent, EMPTY_CONTEXTS } from "./context.ts";
import { applyDeskEvent, EMPTY_DESK_VIEW } from "./desk.ts";
import type { EventStore } from "./event-store.ts";
import { applyArrivalEvent, type ContextFolds, type Fill, NO_ARRIVALS } from "./fill.ts";
import { FREE_TEXT, KEPT_TEXT, meterPieceTitle, partLabelText } from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * What the Monitor and the Context panel share to draw an agent's context
 * (ADR-0047, ADR-0053): the folds it is worked out from, and its bar.
 */

/** The folds an agent's context is worked out from, kept up to date; they stand still while `live` is false. */
export function useContextFolds(store: EventStore, live = true): ContextFolds {
  const options = { live };
  return {
    view: useFold(store, applyDeskEvent, EMPTY_DESK_VIEW, options),
    contexts: useFold(store, applyContextEvent, EMPTY_CONTEXTS, options),
    totals: useFold(store, applyTotalsEvent, EMPTY_TOTALS_STATE, options),
    lists: useFold(store, applyModelsEvent, NO_MODEL_LISTS, options),
    arrivals: useFold(store, applyArrivalEvent, NO_ARRIVALS, options),
  };
}

/**
 * The window as one bar: each part as wide as its share, the free space, then
 * relief's room. With `onChoose`, each piece is a button that chooses its part.
 */
export function Meter(props: {
  fill: Fill;
  window: number;
  onChoose?: (part: ContentsPart) => void;
}) {
  const { fill, window, onChoose } = props;
  const segments: readonly (readonly [ContentsPart, number, string])[] = [
    ...fill.parts.map((part) => [part.kind, part.tokens, partLabelText(part)] as const),
    ["free", fill.free ?? 0, FREE_TEXT],
    ["kept", fill.kept ?? 0, KEPT_TEXT],
  ];
  return (
    <span className="meter">
      {segments.map(([kind, tokens, label]) => {
        // The share is a number, so it is set as a property the stylesheet uses for the width.
        const style = { "--share": tokens / window } as CSSProperties;
        const title = meterPieceTitle(label, tokens, onChoose !== undefined);
        return onChoose === undefined ? (
          <span key={kind} className={`kind-${kind}`} style={style} title={title} />
        ) : (
          <button
            type="button"
            key={kind}
            className={`piece kind-${kind}`}
            style={style}
            title={title}
            aria-label={title}
            onClick={() => onChoose(kind)}
          />
        );
      })}
    </span>
  );
}
