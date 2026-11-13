import { Fragment } from "react";
import type { ErrorDescription, UsageReport } from "../../src/core/agent-event.ts";
import { applyHistoryEvent, EMPTY_HISTORY, lineOf } from "../../src/core/history.ts";
import type { AssistantBlock } from "../../src/core/reply.ts";
import { activityOf, applyActivityEvent, NO_ACTIVITY, statusOf } from "./activity.ts";
import {
  applyAgentEvent,
  blocksOf,
  EMPTY_CONVERSATION,
  type Turn,
  turnsIn,
} from "./conversation.ts";
import { inConversation, shownConversation } from "./conversations.ts";
import { useFollow } from "./follow.ts";
import { PromptBox } from "./prompt-box.tsx";
import { useSession } from "./session.ts";
import { reasoningLabel, retryText, takenOverText } from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * The conversation the reader chose, drawn from the event log and nothing
 * else, and the box that adds to it.
 */
export function ConversationPanel() {
  const { store, token, chosenConversation } = useSession();
  const conversation = useFold(store, applyAgentEvent, EMPTY_CONVERSATION);
  const history = useFold(store, applyHistoryEvent, EMPTY_HISTORY);
  const activity = useFold(store, applyActivityEvent, NO_ACTIVITY);
  const shown = shownConversation(history, chosenConversation);
  const turns = turnsIn(conversation, lineOf(history, shown), shown);
  const from = shown === undefined ? undefined : history.conversations.get(shown);
  // Where what was said in this conversation begins: after the last turn it took over.
  const ownFrom = turns.findIndex(({ takenOver }) => !takenOver);
  const splitAt = from === undefined ? -1 : ownFrom === -1 ? turns.length : ownFrom;
  // Its own calls only, so a reply arriving in another conversation does not turn Send into Stop.
  const here = statusOf(activityOf(activity, inConversation(history, shown)));
  // Keeps the newest text in view until the reader scrolls up to read something earlier.
  const { ref, onScroll } = useFollow<HTMLDivElement>(turns);

  return (
    <section className="panel" aria-label="Conversation">
      <div className="conversation" ref={ref} onScroll={onScroll}>
        {turns.length === 0 && from === undefined && (
          <p className="empty">Send a prompt to start.</p>
        )}
        {turns.map(({ turn, reply }, at) => (
          <Fragment key={turn.id}>
            {at === splitAt && from !== undefined && (
              <p className="note split">{takenOverText(from)}</p>
            )}
            <TurnView turn={turn} reply={reply} />
          </Fragment>
        ))}
        {splitAt === turns.length && from !== undefined && (
          <p className="note split">{takenOverText(from)}</p>
        )}
      </div>
      <PromptBox token={token} activity={here} conversation={shown} />
    </section>
  );
}

/** A turn: its prompt, and its reply unless the line it is shown in left the reply out. */
function TurnView({ turn, reply }: { turn: Turn; reply: boolean }) {
  const { outcome } = turn;
  if (!reply) {
    return (
      <article className="turn">
        <Part label="You">
          <p className="text">{turn.prompt}</p>
        </Part>
      </article>
    );
  }
  return (
    <article className="turn">
      <Part label="You">
        {turn.prompt === undefined ? (
          <p className="note">The log holds no prompt for this reply.</p>
        ) : (
          <p className="text">{turn.prompt}</p>
        )}
      </Part>
      {turn.retries.map((retry) => (
        <p className="note" key={retry.attempt}>
          {retryText(retry)}
        </p>
      ))}
      {blocksOf(turn).map((block, index, all) => (
        // A reply's blocks never change places, so their position identifies them.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above.
        <BlockView key={index} block={block} writing={isWriting(turn, index, all.length)} />
      ))}
      {turn.unrecognizedEvents > 0 && (
        <p className="note">
          {turn.unrecognizedEvents} stream events were not recognized. The wire shows them.
        </p>
      )}
      {outcome.status === "arriving" && (
        <p className="note">{turn.waiting ? "Waiting to try again…" : "Arriving…"}</p>
      )}
      {outcome.status === "completed" && (
        <p className="facts">
          {outcome.stop !== "end" && `Stopped: ${outcome.stopReason} · `}
          {usageLine(outcome.usage)}
        </p>
      )}
      {outcome.status === "failed" && <p className="problem">{failureLine(outcome.error)}</p>}
      {outcome.status === "cancelled" && (
        <p className="note">Cancelled. The reply was stopped before it ended.</p>
      )}
    </article>
  );
}

/** Whether a block is the one the reply is writing into now: the last of a reply still arriving. */
function isWriting(turn: Turn, index: number, count: number): boolean {
  return turn.outcome.status === "arriving" && index === count - 1;
}

/**
 * Text is always given to React as text, never as markup, so nothing in a
 * reply can run. Reasoning is set smaller, and open only while it is being
 * written: once the model moves on it folds away, and the reader can open it
 * again. `open` is set only when `writing` changes, so a block the reader
 * opened stays open.
 */
function BlockView({ block, writing }: { block: AssistantBlock; writing: boolean }) {
  switch (block.type) {
    case "text":
      return (
        <Part label="Model">
          <p className="text">{block.text.trimEnd()}</p>
        </Part>
      );
    case "thinking":
      return (
        <details className="reasoning" open={writing}>
          <summary>{reasoningLabel(block.text, writing)}</summary>
          <p className="text thinking">
            {block.text === ""
              ? "The provider returned no summary of the reasoning."
              : block.text.trimEnd()}
          </p>
        </details>
      );
    case "tool_call":
      return (
        <p className="note">
          Asks for {block.name} {block.input}
        </p>
      );
    case "unrecognized":
      return <p className="note">Unrecognized content block “{block.providerType}”.</p>;
  }
}

function Part({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="part">
      <h2>{label}</h2>
      {children}
    </div>
  );
}

function usageLine(usage: UsageReport): string {
  const { inputTokens, outputTokens, thinkingTokens } = usage;
  if (inputTokens === undefined && outputTokens === undefined) return "not counted by the provider";
  const thinking = thinkingTokens === undefined ? "" : ` (${thinkingTokens} thinking)`;
  return `${inputTokens ?? "?"} in · ${outputTokens ?? "?"} out${thinking}`;
}

function failureLine(error: ErrorDescription): string {
  const cause = error.cause === undefined ? "" : ` (${error.cause.name}: ${error.cause.message})`;
  return `${error.message}${cause}`;
}
