import { useState } from "react";
import type { EventId } from "../../src/core/agent-event.ts";
import type { Command } from "../../src/core/command.ts";
import type { History } from "../../src/core/history.ts";
import {
  applySummaryEvent,
  asksIn,
  NO_SUMMARIES,
  reliefIn,
  reliefSpan,
  summariesIn,
} from "../../src/core/summary.ts";
import { sendCommand } from "./connection.ts";
import { applyLinkEvent, NO_LINKS_NOT_OPENED } from "./links.ts";
import { LinksNotOpenedContext, ModelText } from "./model-text.tsx";
import { useSession } from "./session.ts";
import {
  ACCEPT_SUMMARY_TEXT,
  ASK_SUMMARY_TEXT,
  CANCEL_EDIT_TEXT,
  EDIT_RELIEF_TEXT,
  promptChoiceText,
  reliefInForceText,
  SAVE_RELIEF_TEXT,
  SUMMARIES_HEADING,
  SUMMARY_FROM_LABEL,
  SUMMARY_TO_LABEL,
  summaryFailedText,
  summaryWritingText,
  UNDO_SUMMARY_TEXT,
} from "./text.ts";
import { useFold } from "./use-fold.ts";

/**
 * The summaries of a conversation (ADR-0032, decision 9), under its desk:
 * ask for a summary of a run of whole turns, chosen by their first and last
 * prompts; read and edit a proposal, then accept it; undo a summary in force.
 * The relief in force, which the harness made during a turn (ADR-0044), can
 * be edited or undone too. Each is a command the log records.
 */
export function SummariesView({
  line,
  conversation,
  answering,
}: {
  /** The conversation's line, whose prompts can begin and end a run of turns. */
  line: History;
  conversation: EventId | undefined;
  answering: boolean;
}) {
  const { store, token } = useSession();
  const state = useFold(store, applySummaryEvent, NO_SUMMARIES);
  // The links nothing could open, for the summary each was clicked in (ADR-0045).
  const notOpened = useFold(store, applyLinkEvent, NO_LINKS_NOT_OPENED);
  const prompts = line.messages.flatMap((message) =>
    message.role === "user"
      ? [
          {
            id: message.id,
            text: message.blocks
              .flatMap((block) => (block.type === "text" ? [block.text] : []))
              .join(" "),
          },
        ]
      : [],
  );
  const [from, setFrom] = useState<EventId>();
  const [to, setTo] = useState<EventId>();
  const [drafts, setDrafts] = useState<ReadonlyMap<EventId, string>>(new Map());
  const [problem, setProblem] = useState<string>();
  // The relief's text being edited, while Edit is open.
  const [editing, setEditing] = useState<string>();
  if (conversation === undefined || prompts.length === 0) return null;
  const first = from ?? prompts[0]?.id;
  const last = to ?? first;
  const asks = asksIn(state, conversation);
  const inForce = summariesIn(state, conversation);
  const relief = reliefIn(state, conversation);
  // How many messages the relief stands for: those it covers, the turn's prompt apart.
  const span = relief === undefined ? undefined : reliefSpan(line.messages, relief);
  const stoodFor =
    span === undefined
      ? 0
      : span.end - span.start - (span.anchor !== undefined && span.anchor >= span.start ? 1 : 0);
  const where = { conversation };

  /** Sends a command to the agent, and says whether it took it. */
  async function send(command: Command): Promise<boolean> {
    const result = await sendCommand(token, command);
    setProblem(result.ok ? undefined : result.problem);
    return result.ok;
  }

  return (
    <LinksNotOpenedContext value={notOpened}>
      <section className="pad summaries" aria-label={SUMMARIES_HEADING}>
        <p className="heading">{SUMMARIES_HEADING}</p>
        <div className="row">
          <label className="row">
            {SUMMARY_FROM_LABEL}
            <select value={first} onChange={(event) => setFrom(Number(event.target.value))}>
              {prompts.map(({ id, text }) => (
                <option key={id} value={id}>
                  {promptChoiceText(id, text)}
                </option>
              ))}
            </select>
          </label>
          <label className="row">
            {SUMMARY_TO_LABEL}
            <select value={last} onChange={(event) => setTo(Number(event.target.value))}>
              {prompts.map(({ id, text }) => (
                <option key={id} value={id}>
                  {promptChoiceText(id, text)}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={answering || first === undefined || last === undefined}
            onClick={() =>
              first !== undefined &&
              last !== undefined &&
              void send({ kind: "summarize", from: first, to: last, ...where })
            }
          >
            {ASK_SUMMARY_TEXT}
          </button>
        </div>
        {asks.map((ask) =>
          ask.state === "writing" ? (
            <p className="note" key={ask.id}>
              {summaryWritingText(ask.from, ask.to)}
            </p>
          ) : ask.state === "failed" ? (
            <p className="problem" key={ask.id}>
              {summaryFailedText(ask.why)}
            </p>
          ) : (
            <div className="proposal" key={ask.id}>
              <textarea
                aria-label="The proposed summary"
                rows={Math.min(10, (drafts.get(ask.proposal) ?? ask.text).split("\n").length + 1)}
                value={drafts.get(ask.proposal) ?? ask.text}
                onChange={(event) =>
                  setDrafts(new Map(drafts).set(ask.proposal, event.target.value))
                }
              />
              <button
                type="button"
                disabled={answering}
                onClick={() => {
                  const text = drafts.get(ask.proposal);
                  void send({
                    kind: "accept_summary",
                    proposal: ask.proposal,
                    ...(text === undefined || text === ask.text ? {} : { text }),
                  });
                }}
              >
                {ACCEPT_SUMMARY_TEXT}
              </button>
            </div>
          ),
        )}
        {inForce.map((summary) => (
          <div className="summary" key={summary.id}>
            <p className="note">
              {summary.id} · {promptChoiceText(summary.from, "")} –{" "}
              {promptChoiceText(summary.to, "")}
            </p>
            <ModelText text={summary.text} />
            <button
              type="button"
              disabled={answering}
              onClick={() => void send({ kind: "undo_summary", summary: summary.id, ...where })}
            >
              {UNDO_SUMMARY_TEXT}
            </button>
          </div>
        ))}
        {relief !== undefined && (
          <div className="summary" key={relief.id}>
            <p className="note">
              {reliefInForceText(
                prompts.find(({ id }) => id === relief.prompt)?.text,
                stoodFor,
                relief.shape,
              )}
            </p>
            {editing === undefined ? (
              <ModelText text={relief.text} />
            ) : (
              <textarea
                aria-label="The relief's summary"
                rows={Math.min(10, editing.split("\n").length + 1)}
                value={editing}
                onChange={(event) => setEditing(event.target.value)}
              />
            )}
            <div className="row">
              {editing === undefined ? (
                <button type="button" disabled={answering} onClick={() => setEditing(relief.text)}>
                  {EDIT_RELIEF_TEXT}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={answering || editing.trim() === ""}
                    onClick={() => {
                      const command = {
                        kind: "edit_relief",
                        relief: relief.id,
                        text: editing,
                      } as const;
                      // A refused edit stays open with what was typed, as the desk's does.
                      void send({ ...command, ...where }).then((took) => {
                        if (took) setEditing(undefined);
                      });
                    }}
                  >
                    {SAVE_RELIEF_TEXT}
                  </button>
                  <button type="button" onClick={() => setEditing(undefined)}>
                    {CANCEL_EDIT_TEXT}
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={answering}
                onClick={() => void send({ kind: "undo_relief", relief: relief.id, ...where })}
              >
                {UNDO_SUMMARY_TEXT}
              </button>
            </div>
          </div>
        )}
        {problem !== undefined && <p className="problem">{problem}</p>}
      </section>
    </LinksNotOpenedContext>
  );
}
