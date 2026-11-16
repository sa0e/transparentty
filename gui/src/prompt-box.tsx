import { type FormEvent, useState } from "react";
import type { Answerer, EventId, ProviderOffer } from "../../src/core/agent-event.ts";
import { type CacheLifetime, DEFAULT_LIFETIME } from "../../src/core/cache.ts";
import type { ActivityStatus } from "./activity.ts";
import { sendCommand } from "./connection.ts";
import { LifetimePicker } from "./lifetime-picker.tsx";
import { firstChoice } from "./model-choice.ts";
import { ModelPicker } from "./model-picker.tsx";
import { PromptPicker } from "./prompt-picker.tsx";
import { ANSWERED_BY_TEXT, DEFAULT_PROMPT_TEXT } from "./text.ts";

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
 *
 * With no conversation yet, the box asks who answers, and the first prompt
 * starts a conversation answered by the model chosen, then goes to it: the
 * model is chosen before anything is sent (ADR-0028, ADR-0029).
 */
export function PromptBox({
  token,
  activity,
  conversation,
  providers,
}: {
  token: string;
  activity: ActivityStatus;
  conversation: EventId | undefined;
  providers: readonly ProviderOffer[];
}) {
  const where = conversation === undefined ? {} : { conversation };
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();
  const choosing = conversation === undefined && providers.length > 0;
  const [by, setBy] = useState<Answerer>();
  const [prompt, setPrompt] = useState<string>();
  const [cache, setCache] = useState<CacheLifetime>();
  const chosen = by ?? firstChoice(providers);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (text.trim() === "") return;
    let to: { conversation?: EventId } = where;
    if (choosing) {
      const started = await sendCommand(token, {
        kind: "start",
        ...chosen,
        ...(prompt === undefined ? {} : { prompt }),
        ...(cache === undefined ? {} : { cache }),
      });
      if (!started.ok) {
        setProblem(started.problem);
        return;
      }
      to = started.events[0] === undefined ? {} : { conversation: started.events[0] };
    }
    const result = await sendCommand(token, { kind: "prompt", text, ...to });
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
      {choosing && (
        <div className="starts">
          <PromptPicker value={prompt} onChange={setPrompt} unnamed={DEFAULT_PROMPT_TEXT} />
          <ModelPicker label={ANSWERED_BY_TEXT} value={by} onChange={setBy} />
          <LifetimePicker value={cache ?? DEFAULT_LIFETIME} onChange={setCache} />
        </div>
      )}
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
