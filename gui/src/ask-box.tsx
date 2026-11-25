import { useState } from "react";
import type { EventId } from "../../src/core/agent-event.ts";
import { argumentFromAsk } from "../../src/core/rules.ts";
import type { ActivityStatus } from "./activity.ts";
import type { WaitingAsk } from "./asks.ts";
import { sendCommand } from "./connection.ts";
import { DiffView } from "./diff-view.tsx";
import { StopButton } from "./prompt-box.tsx";
import { useSession } from "./session.ts";
import {
  ALWAYS_WORDS_HINT,
  ALWAYS_WORDS_LABEL,
  alwaysFileText,
  DENY_WORDS_PLACEHOLDER,
  WAITING_TEXT,
} from "./text.ts";

/**
 * The ask an agent's call waits on, in the prompt box's place, which is
 * hidden until it is answered, so its answers are on screen however far the
 * transcript is scrolled (ADR-0025 and ADR-0038, with notes); Stop stands in
 * it, as it stood in the prompt box.
 * It shows what the call would do, with Allow once; Always allow, which makes
 * a rule for the rest of the run; or Deny with the words in the field. For a
 * file, a line says what the rule would cover, worked out as the agent works
 * it out; for a command, a second field holds the words the rule allows, the
 * whole command to begin with (the owner's choice), so widening it is the
 * reader's own edit. The box goes when the log says the ask is answered. It
 * is keyed by the ask's id, so words typed for one ask do not stay for the next.
 */
export function AskBox({
  waiting,
  conversation,
  activity,
}: {
  waiting: WaitingAsk;
  conversation: EventId;
  activity: ActivityStatus;
}) {
  const { id, name, input, preview, argument } = waiting;
  const { token } = useSession();
  const [words, setWords] = useState("");
  const [allowed, setAllowed] = useState(() => commandOf(input) ?? "");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  async function answer(kind: "allow" | "deny" | "always_allow") {
    setSending(true);
    setProblem(undefined);
    const text = kind === "deny" && words.trim() !== "" ? { text: words.trim() } : {};
    const named =
      kind === "always_allow" && argument === "command" && allowed.trim() !== ""
        ? { command: allowed.trim() }
        : {};
    const result = await sendCommand(token, { kind, ask: id, ...text, ...named });
    setSending(false);
    if (!result.ok) setProblem(result.problem);
  }
  const path = preview?.change?.path;
  const covered = path === undefined ? undefined : argumentFromAsk({ path }, undefined);
  const always = (
    <button type="button" disabled={sending} onClick={() => void answer("always_allow")}>
      Always allow
    </button>
  );
  return (
    <section className="ask askbox" aria-label="Permission">
      <p className="toolhead">
        <span className="toolname">{name}</span>
        <span className="toolstate">{WAITING_TEXT}</span>
      </p>
      {preview !== undefined && <p className="asksummary">{preview.summary}</p>}
      {preview?.change !== undefined && <DiffView diff={preview.change.diff} />}
      <div className="askrow">
        <StopButton
          token={token}
          conversation={conversation}
          activity={activity}
          onProblem={setProblem}
        />
        <input
          className="askwords"
          type="text"
          value={words}
          onChange={(event) => setWords(event.target.value)}
          placeholder={DENY_WORDS_PLACEHOLDER}
          aria-label="Words for the model, if you deny"
        />
        <button type="button" disabled={sending} onClick={() => void answer("allow")}>
          Allow once
        </button>
        {argument === "path" && always}
        <button type="button" disabled={sending} onClick={() => void answer("deny")}>
          Deny
        </button>
      </div>
      {covered !== undefined && "path" in covered && (
        <p className="note">{alwaysFileText(name, covered.path)}</p>
      )}
      {argument === "command" && (
        <>
          <div className="askrow">
            <input
              className="askwords mono"
              type="text"
              value={allowed}
              onChange={(event) => setAllowed(event.target.value)}
              aria-label={ALWAYS_WORDS_LABEL}
            />
            {always}
          </div>
          <p className="note">{ALWAYS_WORDS_HINT}</p>
        </>
      )}
      {problem !== undefined && <p className="problem">{problem}</p>}
    </section>
  );
}

/** The command a call of `run_command` asked for, read from its input; nothing if the input holds none. */
function commandOf(input: string): string | undefined {
  try {
    const value: unknown = JSON.parse(input);
    if (typeof value !== "object" || value === null || !("command" in value)) return undefined;
    const { command } = value;
    return typeof command === "string" ? command : undefined;
  } catch {
    return undefined;
  }
}
