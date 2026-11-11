import { useEffect, useRef } from "react";
import type { ErrorDescription, UsageReport } from "../../src/core/agent-event.ts";
import type { AssistantBlock } from "../../src/core/reply.ts";
import { applyAgentEvent, blocksOf, EMPTY_CONVERSATION, type Turn } from "./conversation.ts";
import type { EventStore } from "./event-store.ts";
import { useFold } from "./use-fold.ts";

/** The conversation, drawn from the event log and nothing else. */
export function ConversationPanel({ store }: { store: EventStore }) {
  const conversation = useFold(store, applyAgentEvent, EMPTY_CONVERSATION);
  const end = useRef<HTMLDivElement>(null);

  // Keeps the newest text in view. It follows the reply even when the reader has scrolled up.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the effect must run whenever the conversation changes.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [conversation]);

  return (
    <section className="conversation" aria-label="Conversation">
      {conversation.turns.length === 0 && <p className="empty">Send a prompt to start.</p>}
      {conversation.turns.map((turn) => (
        <TurnView key={turn.id} turn={turn} />
      ))}
      <div ref={end} />
    </section>
  );
}

function TurnView({ turn }: { turn: Turn }) {
  const { outcome } = turn;
  return (
    <article className="turn">
      <Part label="You">
        {turn.prompt === undefined ? (
          <p className="note">The log holds no prompt for this reply.</p>
        ) : (
          <p className="text">{turn.prompt}</p>
        )}
      </Part>
      {blocksOf(turn).map((block, index) => (
        // A reply's blocks never change places, so their position identifies them.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above.
        <BlockView key={index} block={block} />
      ))}
      {turn.unrecognizedEvents > 0 && (
        <p className="note">
          {turn.unrecognizedEvents} stream events were not recognized. The wire shows them.
        </p>
      )}
      {outcome.status === "arriving" && <p className="note">Arriving…</p>}
      {outcome.status === "completed" && (
        <p className="facts">
          {outcome.stopReason !== "end_turn" && `Stopped: ${outcome.stopReason} · `}
          {usageLine(outcome.usage)}
        </p>
      )}
      {outcome.status === "failed" && <p className="problem">{failureLine(outcome.error)}</p>}
    </article>
  );
}

/** Text is always given to React as text, never as markup, so nothing in a reply can run. */
function BlockView({ block }: { block: AssistantBlock }) {
  switch (block.type) {
    case "text":
      return (
        <Part label="Model">
          <p className="text">{block.text.trimEnd()}</p>
        </Part>
      );
    case "thinking":
      return (
        <Part label="Thinking">
          <p className="text thinking">
            {block.text === ""
              ? "The provider returned no summary of the reasoning."
              : block.text.trimEnd()}
          </p>
        </Part>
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
  const thinking = usage.thinkingTokens === undefined ? "" : ` (${usage.thinkingTokens} thinking)`;
  return `${usage.inputTokens} in · ${usage.outputTokens} out${thinking}`;
}

function failureLine(error: ErrorDescription): string {
  const cause = error.cause === undefined ? "" : ` (${error.cause.name}: ${error.cause.message})`;
  return `${error.message}${cause}`;
}
