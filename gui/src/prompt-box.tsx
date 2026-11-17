import { type FormEvent, useState } from "react";
import type { EventId } from "../../src/core/agent-event.ts";
import type { ActivityStatus } from "./activity.ts";
import { sendCommand } from "./connection.ts";

/**
 * The prompt box of one conversation: the text, and Send or Stop. A prompt
 * and a stop are commands to the agent; what comes of them arrives as events,
 * and the conversation panel draws them from there.
 *
 * Which button is shown follows the log (`activity`), not what was clicked
 * here, so a reply started or stopped from elsewhere changes it just the same.
 *
 * It is drawn only for a conversation that exists: a conversation is started
 * in the Conversations panel, never from here (ADR-0034, decision 4).
 */
export function PromptBox({
  token,
  activity,
  conversation,
}: {
  token: string;
  activity: ActivityStatus;
  conversation: EventId;
}) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (text.trim() === "") return;
    const result = await sendCommand(token, { kind: "prompt", text, conversation });
    if (result.ok) setText("");
    setProblem(result.ok ? undefined : result.problem);
  }

  async function stop(): Promise<void> {
    const result = await sendCommand(token, { kind: "cancel", conversation });
    setProblem(result.ok ? undefined : result.problem);
  }

  return (
    <form className="prompt" onSubmit={submit}>
      {problem !== undefined && <p className="problem">{problem}</p>}
      <div className="row">
        <input
          aria-label="Prompt"
          placeholder="Explain this stack trace"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        {activity === "idle" ? (
          <button type="submit">Send</button>
        ) : (
          <button type="button" onClick={stop} disabled={activity === "stopping"}>
            {activity === "stopping" ? "Stopping…" : "Stop"}
          </button>
        )}
      </div>
    </form>
  );
}
