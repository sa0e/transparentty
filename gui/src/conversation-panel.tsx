import { Fragment } from "react";
import type { ErrorDescription, EventId, UsageReport } from "../../src/core/agent-event.ts";
import { applyHistoryEvent, EMPTY_HISTORY, lineOf } from "../../src/core/history.ts";
import type { AssistantBlock } from "../../src/core/reply.ts";
import { activityOf, applyActivityEvent, NO_ACTIVITY, statusOf } from "./activity.ts";
import {
  applyAgentEvent,
  blocksOf,
  EMPTY_CONVERSATION,
  type Outcome,
  type Round,
  roundsOf,
  type ToolState,
  type Turn,
  toolStatesOf,
  turnsIn,
} from "./conversation.ts";
import { inConversation, shownConversation } from "./conversations.ts";
import { useFollow } from "./follow.ts";
import { PromptBox } from "./prompt-box.tsx";
import { useSession } from "./session.ts";
import { reasoningLabel, retryText, takenOverText, toolStateText } from "./text.ts";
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
  // What became of each call, read from core's own history, where the runs and their results are.
  const tools = toolStatesOf(history);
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
            <TurnView turn={turn} reply={reply} tools={tools} />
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
function TurnView(props: { turn: Turn; reply: boolean; tools: ReadonlyMap<EventId, ToolState> }) {
  const { turn, reply, tools } = props;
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
  const rounds = roundsOf(turn);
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
      {rounds.map((round, at) => (
        // A turn's rounds only ever grow at the end, so their position identifies them.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above.
        <RoundView key={at} round={round} last={at === rounds.length - 1} tools={tools} />
      ))}
      {turn.unrecognizedEvents > 0 && (
        <p className="note">
          {turn.unrecognizedEvents} stream events were not recognized. The wire shows them.
        </p>
      )}
      {outcome.status === "arriving" && (
        <p className="note">{turn.waiting ? "Waiting to try again…" : "Arriving…"}</p>
      )}
      {outcome.status === "failed" && <p className="problem">{failureLine(outcome.error)}</p>}
      {outcome.status === "cancelled" && (
        <p className="note">Cancelled. The reply was stopped before it ended.</p>
      )}
    </article>
  );
}

/** One round's reply, each call with what became of it, and the round's counts once it has ended. */
function RoundView(props: { round: Round; last: boolean; tools: ReadonlyMap<EventId, ToolState> }) {
  const { round, last, tools } = props;
  const blocks = blocksOf(round);
  return (
    <>
      {blocks.map((block, index) => {
        const start = round.starts.get(index);
        return (
          <BlockView
            // biome-ignore lint/suspicious/noArrayIndexKey: a reply's blocks never change places, so their position identifies them.
            key={index}
            block={block}
            writing={last && round.outcome.status === "arriving" && index === blocks.length - 1}
            tool={start === undefined ? undefined : tools.get(start)}
          />
        );
      })}
      {round.outcome.status === "completed" && <p className="facts">{factsLine(round.outcome)}</p>}
    </>
  );
}

/** A completed round in one line: why it stopped, unless it simply finished, and what it cost. */
function factsLine(outcome: Extract<Outcome, { status: "completed" }>): string {
  const stopped =
    outcome.stop === "tool"
      ? "Asked for tools · "
      : outcome.stop === "end"
        ? ""
        : `Stopped: ${outcome.stopReason} · `;
  return `${stopped}${usageLine(outcome.usage)}`;
}

/**
 * Text is always given to React as text, never as markup, so nothing in a
 * reply can run. Reasoning is set smaller, and open only while it is being
 * written: once the model moves on it folds away, and the reader can open it
 * again. `open` is set only when `writing` changes, so a block the reader
 * opened stays open.
 */
function BlockView(props: {
  block: AssistantBlock;
  writing: boolean;
  tool: ToolState | undefined;
}) {
  const { block, writing, tool } = props;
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
      return <ToolCard name={block.name} input={block.input} tool={tool} />;
    case "unrecognized":
      return <p className="note">Unrecognized content block “{block.providerType}”.</p>;
  }
}

/**
 * A call and what became of it, together: they are sent together or not at
 * all. No state shows while the call is being written, or when it never ran
 * and has no result.
 */
function ToolCard(props: { name: string; input: string; tool: ToolState | undefined }) {
  const { name, input, tool } = props;
  return (
    <div className={`toolcard ${tool?.state ?? "asked"}`}>
      <p className="toolhead">
        <span>
          {name} <code>{input}</code>
        </span>
        {tool !== undefined && <span className="toolstate">{toolStateText(tool.state)}</span>}
      </p>
      {tool !== undefined && tool.state !== "running" && (
        <pre className="toolresult">{tool.text}</pre>
      )}
    </div>
  );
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
