import { Fragment, useState } from "react";
import type { EventId } from "../../src/core/agent-event.ts";
import type { HistoryBlock, Message } from "../../src/core/history.ts";
import { shownConversation } from "./conversations.ts";
import {
  applyHistoryViewEvent,
  EMPTY_HISTORY_VIEW,
  type Mark,
  markOf,
  markOfEmpty,
  shownLineOf,
  shownOf,
  tallyOf,
} from "./history.ts";
import { useSession } from "./session.ts";
import {
  blockLabel,
  blockText,
  countOf,
  firstLine,
  marksLine,
  markText,
  messageLine,
  sizeText,
  tallyText,
} from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * Everything that was said, as the agent holds it: each prompt and each block
 * of each reply, a failed reply included. Beside each is what one request did
 * with it: sent it, left it out and why, or was built before it existed.
 * Read-only. The request is the one the reader chose, here or in another
 * panel, and the newest until they choose.
 */
export function HistoryPanel() {
  const { store, chosenRequest, chooseRequest, chosenConversation } = useSession();
  const view = useFold(store, applyHistoryViewEvent, EMPTY_HISTORY_VIEW);
  const [open, setOpen] = useState<EventId>();
  const conversation = shownConversation(view.history, chosenConversation);
  const line = shownLineOf(view, conversation);
  const { messages } = line;
  const shown = shownOf(view, chosenRequest, conversation);
  const { choice } = shown;
  const tally = tallyOf(line, choice);
  const whole = wholeOf(messages, open);
  // The text a request sent in an item's place, when it sent an edited version.
  const sentAs = (item: EventId): string | undefined => {
    const version = choice?.edited.get(item);
    return version === undefined ? undefined : view.versions.get(version);
  };
  const wholeSent = whole === undefined ? undefined : sentAs(whole.block.id);

  if (messages.length === 0) {
    return (
      <section className="panel" aria-label="History">
        <p className="empty pad">Nothing has been said yet.</p>
      </section>
    );
  }

  return (
    <section className="panel" aria-label="History">
      <header className="head">
        <span>
          {countOf(tally.items, "item")}
          <span className="note">{` · ${marksLine(shown)}`}</span>
        </span>
        <span className="row">
          <button
            type="button"
            disabled={shown.previous === undefined}
            onClick={() => chooseRequest(shown.previous)}
          >
            Previous
          </button>
          <button
            type="button"
            disabled={shown.next === undefined}
            onClick={() => chooseRequest(shown.next)}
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
      <ul className="rows said">
        {messages.map((message) => (
          <Fragment key={message.id}>
            <li className={groupClass(message)}>
              {messageLine(message)}
              {message.blocks.length === 0 && <MarkView mark={markOfEmpty(choice, message)} />}
            </li>
            {message.blocks.map((block) => {
              const sent = sentAs(block.id);
              return (
                <li key={block.id}>
                  <button
                    type="button"
                    className="rowbutton"
                    aria-pressed={block.id === open}
                    onClick={() => setOpen(block.id === open ? undefined : block.id)}
                  >
                    <span>{block.id}</span>
                    <span className="clip">{blockLabel(message.role, block)}</span>
                    <span className="clip">{firstLine(blockText(block))}</span>
                    <span>{sizeText(blockText(block).length)}</span>
                    <MarkView mark={markOf(choice, message, block)} />
                  </button>
                  {sent !== undefined && <p className="sentas clip">sent as: {firstLine(sent)}</p>}
                </li>
              );
            })}
          </Fragment>
        ))}
      </ul>
      {choice !== undefined && <p className="note pad">{tallyText(tally)}</p>}
      {/* Text is always given to React as text, never as markup, so nothing in a block can run. */}
      {whole !== undefined && (
        <div className="detail">
          <h2>
            Item {whole.block.id}, {blockLabel(whole.role, whole.block)}, as the history holds it
          </h2>
          <pre className="wire">{blockText(whole.block)}</pre>
          {wholeSent !== undefined && (
            <>
              <h2>Sent in this request as edited</h2>
              <pre className="wire">{wholeSent}</pre>
            </>
          )}
        </div>
      )}
    </section>
  );
}

/** A mark in words, styled by its kind. Nothing when there is no request to read marks from. */
function MarkView({ mark }: { mark: Mark | undefined }) {
  if (mark === undefined) return null;
  const text = markText(mark);
  // The title shows the words whole when the column is too narrow for them.
  return (
    <span className={`mark ${mark.status} clip`} title={text}>
      {text}
    </span>
  );
}

/** A reply that failed is set apart from the others. */
function groupClass(message: Message): string {
  return message.role === "assistant" && message.outcome.status === "failed"
    ? "group bad"
    : "group";
}

/** The block with this id and the role of its message, if the history still holds it. */
function wholeOf(
  messages: readonly Message[],
  id: EventId | undefined,
): { role: Message["role"]; block: HistoryBlock } | undefined {
  if (id === undefined) return undefined;
  for (const message of messages) {
    const block = message.blocks.find((held) => held.id === id);
    if (block !== undefined) return { role: message.role, block };
  }
  return undefined;
}
