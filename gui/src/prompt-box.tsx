import { type FormEvent, type Ref, useState } from "react";
import type { EventId } from "../../src/core/agent-event.ts";
import type { ActivityStatus } from "./activity.ts";
import { sendCommand } from "./connection.ts";
import { PromptText } from "./prompt-text.tsx";
import { CHAT_PROMPT_PLACEHOLDER, CODE_PROMPT_PLACEHOLDER } from "./text.ts";

/**
 * The prompt box of one conversation: the text, and Send or Stop. A prompt
 * and a stop are commands to the agent; what comes of them arrives as events,
 * and the conversation panel draws them from there. Its placeholder is the
 * side's own, a chat's or a coding session's, or the next prompt the model
 * suggested (ADR-0055). Its text is the panel's, which a suggestion's Use fills.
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
  chat,
  text,
  setText,
  suggestion,
  box,
}: {
  token: string;
  activity: ActivityStatus;
  conversation: EventId;
  chat: boolean;
  text: string;
  setText: (text: string) => void;
  suggestion: string | undefined;
  box: Ref<HTMLTextAreaElement>;
}) {
  const [problem, setProblem] = useState<string>();

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (text.trim() === "") return;
    const result = await sendCommand(token, { kind: "prompt", text, conversation });
    if (result.ok) setText("");
    setProblem(result.ok ? undefined : result.problem);
  }

  return (
    <form className="prompt" onSubmit={submit}>
      {problem !== undefined && <p className="problem">{problem}</p>}
      <div className="row">
        <PromptText
          value={text}
          placeholder={chat ? CHAT_PROMPT_PLACEHOLDER : CODE_PROMPT_PLACEHOLDER}
          suggestion={suggestion}
          onChange={setText}
          ref={box}
        />
        {activity === "idle" ? (
          <button type="submit">Send</button>
        ) : (
          <StopButton
            token={token}
            conversation={conversation}
            activity={activity}
            onProblem={setProblem}
          />
        )}
      </div>
    </form>
  );
}

/**
 * Stops what a conversation is doing: its reply, its tools, and a wait on the
 * user. It is the prompt box's Stop, and the one a box that waits on the user
 * holds while the prompt box is hidden. What it says follows the log
 * (`activity`); a refusal goes to `onProblem`, and a stop taken clears it.
 */
export function StopButton({
  token,
  conversation,
  activity,
  className,
  onProblem,
}: {
  token: string;
  conversation: EventId;
  activity: ActivityStatus;
  className?: string;
  onProblem: (problem: string | undefined) => void;
}) {
  async function stop(): Promise<void> {
    const result = await sendCommand(token, { kind: "cancel", conversation });
    onProblem(result.ok ? undefined : result.problem);
  }
  return (
    <button
      type="button"
      className={className}
      onClick={() => void stop()}
      disabled={activity === "stopping"}
    >
      {activity === "stopping" ? "Stopping…" : "Stop"}
    </button>
  );
}
