import type { CSSProperties } from "react";
import { applyHistoryEvent, EMPTY_HISTORY } from "../../src/core/history.ts";
import { applyActivityEvent, NO_ACTIVITY } from "./activity.ts";
import { type ConversationRow, rowsOf, shownConversation } from "./conversations.ts";
import { useSession } from "./session.ts";
import { conversationLabel, countOf } from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * Every conversation of the log as a small tree, a split under the one it was
 * split from. Choosing one moves every other panel but Events to it.
 */
export function ConversationsPanel() {
  const { store, chosenConversation, chooseConversation } = useSession();
  const history = useFold(store, applyHistoryEvent, EMPTY_HISTORY);
  const activity = useFold(store, applyActivityEvent, NO_ACTIVITY);
  const rows = rowsOf(history, activity.open);
  const shown = shownConversation(history, chosenConversation);

  return (
    <section className="panel" aria-label="Conversations">
      {rows.length === 0 ? (
        <p className="empty pad">No conversation has started yet.</p>
      ) : (
        <ul className="conversations">
          {rows.map((row) => (
            <Row
              key={row.id}
              row={row}
              chosen={row.id === shown}
              choose={() => chooseConversation(row.id)}
            />
          ))}
        </ul>
      )}
      <p className="note pad">The Events panel shows every conversation at once.</p>
    </section>
  );
}

function Row({
  row,
  chosen,
  choose,
}: {
  row: ConversationRow;
  chosen: boolean;
  choose: () => void;
}) {
  return (
    // The depth is a number of steps, so it is set as a property the stylesheet multiplies.
    <li style={{ "--depth": row.depth } as CSSProperties}>
      <button type="button" aria-pressed={chosen} onClick={choose}>
        <span className="label">{conversationLabel(row)}</span>
        <span className="note">{countOf(row.prompts, "prompt")}</span>
        {row.arriving && <span className="arriving" title="A reply is arriving" />}
      </button>
    </li>
  );
}
