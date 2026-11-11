import { type FormEvent, useState } from "react";
import { sendCommand } from "./connection.ts";

/**
 * Sends a prompt as a command. The reply is not this component's business:
 * it arrives as events, and the conversation panel draws it from there.
 */
export function PromptBox({ token }: { token: string }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (text.trim() === "") return;
    const result = await sendCommand(token, { kind: "prompt", text });
    if (result.ok) setText("");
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
        <button type="submit">Send</button>
      </div>
    </form>
  );
}
