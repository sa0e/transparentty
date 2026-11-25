import { createContext, useEffect, useState } from "react";
import type { EventId } from "../../src/core/agent-event.ts";
import { useFollow } from "./follow.ts";
import { useSession } from "./session.ts";
import { NO_SUBAGENTS, type SubagentView } from "./subagents.ts";
import {
  CLOSED_TEXT,
  NO_WORK_TEXT,
  OPEN_TEXT,
  subagentFactsText,
  subagentIdText,
  WORK_TEXT,
  workLineText,
} from "./text.ts";

/** The subagents of the agent shown, by id, for the `delegate` cards of its conversation (ADR-0039). */
export const SubagentsContext = createContext<ReadonlyMap<EventId, SubagentView>>(NO_SUBAGENTS);

/**
 * On a boss's `delegate` card, the subagent its call started (ADR-0039): its
 * id, what it runs as and what it is doing, Open, which shows it in the Agent
 * panel, and its work, a line each for what it wrote and each call it made,
 * in a box of about six lines that scrolls and keeps the newest in view: the
 * work of the prompt this call gave it, when it says. The box is open while
 * the call runs and folds when it ends (the owner's choice); the reader can
 * open or fold it at any time.
 */
export function SubagentLine(props: {
  subagent: SubagentView;
  /** The prompt this call gave the subagent; its work alone is shown. */
  prompt: EventId | undefined;
  /** Whether this call still runs: the box is open while it does. */
  running: boolean;
}) {
  const { subagent, prompt, running } = props;
  const { chooseConversation } = useSession();
  const [open, setOpen] = useState(running);
  useEffect(() => setOpen(running), [running]);
  const lines =
    prompt === undefined ? subagent.lines : subagent.lines.filter((line) => line.prompt === prompt);
  const { ref, onScroll } = useFollow<HTMLDivElement>(lines);
  const facts = subagentFactsText(subagent);
  return (
    <div className="subagent">
      <p className="subagenthead">
        <span className="subagentid">{subagentIdText(subagent.id)}</span>
        <span className="subagentfacts" title={facts}>
          {facts}
        </span>
        {subagent.closed === true ? (
          <span className="subagentopen note">{CLOSED_TEXT}</span>
        ) : (
          <button
            type="button"
            className="subagentopen"
            onClick={() => chooseConversation(subagent.id)}
          >
            {OPEN_TEXT}
          </button>
        )}
      </p>
      <details
        className="change"
        open={open}
        onToggle={(event) => setOpen(event.currentTarget.open)}
      >
        <summary className="changesummary">{WORK_TEXT}</summary>
        <div className="work" ref={ref} onScroll={onScroll}>
          {lines.length === 0 ? (
            <p className="note">{NO_WORK_TEXT}</p>
          ) : (
            lines.map((line, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a subagent's work only grows at its end, so a line's place identifies it.
              <p key={at} className={line.kind === "call" ? "workcall" : "worktext"}>
                {workLineText(line)}
              </p>
            ))
          )}
        </div>
      </details>
    </div>
  );
}
