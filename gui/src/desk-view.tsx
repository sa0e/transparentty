import { useState } from "react";
import type { EventId, UsageReport } from "../../src/core/agent-event.ts";
import { applyDeskEvent, type DeskItem, deskOf, EMPTY_DESK_VIEW, tileShape } from "./desk.ts";
import { useSession } from "./session.ts";
import { blockLabel, blockText, deskLine, offText, pileText, sizeText, whoText } from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * The desk: what the next request will hold, sorted into piles by kind, each
 * item a tile sized by how much text it holds. Below it, what will not be
 * sent, and why. Read-only for now.
 *
 * `lastUsage` is the provider's count for the newest request that was
 * answered, which is the nearest thing to a size in tokens there is.
 */
export function DeskView({ lastUsage }: { lastUsage: UsageReport | undefined }) {
  const { store } = useSession();
  const view = useFold(store, applyDeskEvent, EMPTY_DESK_VIEW);
  const desk = deskOf(view);
  const [open, setOpen] = useState<EventId>();

  if (desk === undefined || desk.items + desk.off.length === 0) {
    return <p className="empty pad">Nothing is on the desk yet. Send a prompt to start.</p>;
  }
  const all = [...desk.piles.flatMap(({ items }) => items), ...desk.off];
  const whole = all.find(({ id }) => id === open);

  return (
    <>
      <div className="desk">
        {desk.piles.map((pile) => {
          const { title, total } = pileText(pile);
          return (
            <section className="pile" key={pile.kind} aria-label={title}>
              <p className="pilehead">
                <span>{title}</span>
                <span>{total}</span>
              </p>
              <div className="tiles">
                {pile.items.map((item) => (
                  <Tile
                    key={item.id}
                    item={item}
                    open={item.id === open}
                    onOpen={() => setOpen(item.id === open ? undefined : item.id)}
                  />
                ))}
              </div>
            </section>
          );
        })}
      </div>
      <p className="note pad">{deskLine(desk, lastUsage)}</p>
      {desk.off.length > 0 && (
        <ul className="off">
          <li className="caption">Off the desk</li>
          {desk.off.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="chip"
                aria-pressed={item.id === open}
                onClick={() => setOpen(item.id === open ? undefined : item.id)}
              >
                {item.id} · {whoText(item)} · {offText(item.reason)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {/* Text is always given to React as text, never as markup, so nothing in an item can run. */}
      {whole !== undefined && (
        <div className="detail">
          <h2>
            Item {whole.id}, {blockLabel(whole.role, whole.block)}, as the history holds it
          </h2>
          <pre className="wire">{blockText(whole.block)}</pre>
        </div>
      )}
    </>
  );
}

/** One item on the desk. Its size on screen follows the size of its text. */
function Tile(props: { item: DeskItem; open: boolean; onOpen: () => void }) {
  const { item, open } = props;
  const { basis, lines, fills } = tileShape(item.characters);
  return (
    // The shape is a length and a count, not a colour, so it is set here and not in the stylesheet.
    <div
      className={`tile ${item.role}${open ? " open" : ""}`}
      style={{ flexBasis: `${basis}px`, flexGrow: fills ? 1 : 0 }}
    >
      <p className="tilehead">
        <span>{item.id}</span>
        <span>{sizeText(item.characters)}</span>
      </p>
      <button
        type="button"
        className="tilebody"
        aria-pressed={open}
        style={{ WebkitLineClamp: lines }}
        onClick={props.onOpen}
      >
        {blockText(item.block).trim()}
      </button>
    </div>
  );
}
