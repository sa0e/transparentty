import { type FormEvent, useState } from "react";
import type { EventId } from "../../src/core/agent-event.ts";
import type { ActivityStatus } from "./activity.ts";
import { sendCommand } from "./connection.ts";

/**
 * Sends a prompt as a command, and while a reply is being awaited, the
 * command that stops it. Neither result is this component's business: both
 * arrive as events, and the conversation panel draws them from there.
 *
 * Which button is shown follows the log (`activity`), not what was clicked
 * here, so a reply started or stopped from elsewhere changes it just the same.
 *
 * Both go to the conversation the panel shows. `undefined` names none, which
 * the agent takes to be the first for a prompt and every reply for a stop.
 */
export function PromptBox({
  token,
  activity,
  conversation,
}: {
  token: string;
  activity: ActivityStatus;
  conversation: EventId | undefined;
}) {
  const where = conversation === undefined ? {} : { conversation };
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (text.trim() === "") return;
    const result = await sendCommand(token, { kind: "prompt", text, ...where });
    if (result.ok) setText("");
    setProblem(result.ok ? undefined : result.problem);
  }

  async function stop(): Promise<void> {
    const result = await sendCommand(token, { kind: "cancel", ...where });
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
