import { type FormEvent, useState } from "react";
import type { Answerer } from "../../src/core/agent-event.ts";
import { effortFor } from "../../src/core/effort.ts";
import { sendCommand } from "./connection.ts";
import { Fields } from "./field.tsx";
import { levelsOf, savedPick, savePick, startingChoice } from "./model-choice.ts";
import { ModelPicker, useModelGroups } from "./model-picker.tsx";
import { useSession } from "./session.ts";
import { CHAT_PROMPT_PLACEHOLDER, MODEL_FIELD } from "./text.ts";

/**
 * How a chat begins (ADR-0053, the owner's choice): with no agent yet, the
 * Agent panel offers a model and a prompt box, and Send starts the chat's
 * agent on that model, then sends it the prompt, as two commands each
 * recorded as any other. A coding session still starts its agents in the
 * Session panel only (ADR-0034, decision 4); a chat can too, from the Chat
 * panel's New agent, which offers a prompt, an effort and a cache lifetime.
 */
export function ChatStart() {
  const { token, chooseConversation, preferences } = useSession();
  const groups = useModelGroups();
  // The model picked last, as New agent starts on (ADR-0050), until another is chosen here.
  const [picked, setPicked] = useState(() => savedPick(preferences));
  const [by, setBy] = useState<Answerer>();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();
  const answerer = by ?? startingChoice(groups, {}, picked).chosen;
  // The model's own default level, as New agent gives it (ADR-0037).
  const levels = levelsOf(groups, answerer);
  const level = "levels" in levels ? effortFor(undefined, levels.levels) : undefined;

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (text.trim() === "") return;
    const started = await sendCommand(token, {
      kind: "start",
      ...answerer,
      ...(level === undefined ? {} : { effort: level }),
    });
    if (!started.ok) return setProblem(started.problem);
    const [conversation] = started.events;
    if (conversation === undefined) return;
    if (answerer !== undefined) setPicked(savePick(preferences, picked, answerer));
    // Once the log has the agent, its own prompt box takes over and this goes. A prompt refused
    // at once to an agent just started, which none of today's refusals would be, goes unseen with it.
    const sent = await sendCommand(token, { kind: "prompt", text, conversation });
    setProblem(sent.ok ? undefined : sent.problem);
    chooseConversation(conversation);
  }

  return (
    <form className="prompt chatstart" onSubmit={submit}>
      {problem !== undefined && <p className="problem">{problem}</p>}
      <Fields>
        <ModelPicker label={MODEL_FIELD} value={answerer} onChange={setBy} />
      </Fields>
      <div className="row">
        <input
          aria-label="Prompt"
          placeholder={CHAT_PROMPT_PLACEHOLDER}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit">Send</button>
      </div>
    </form>
  );
}
