import { useState } from "react";
import type { Command } from "../../src/core/command.ts";
import { DEFAULT_PROMPT, type ListedPrompt, PROMPT_NAME } from "../../src/core/system-prompt.ts";
import { sendCommand } from "./connection.ts";
import { promptGroupsOf, removeCommandOf, stockTemplateOf, usePrompts } from "./prompts.ts";
import { useSession } from "./session.ts";
import {
  BAD_PROMPT_NAME_TEXT,
  CHAT_PROMPT_NOTE,
  DEFAULT_PROMPT_NOTE,
  deleteConfirmText,
  folderOf,
  HIDDEN_PROMPT_NOTE,
  NEW_PROMPT_PLACEHOLDER,
  NO_PROMPTS_NOTE,
  NO_PROMPTS_TEXT,
  NOT_USED_TEXT,
  PROMPTS_NOTE,
  projectPromptNote,
  promptFromText,
  RESET_CONFIRM_TEXT,
  refusedPromptNote,
  sizeText,
} from "./text.ts";

/**
 * Every prompt (ADR-0030): the project's, shown and edited as files, and the
 * user's, written here, the only files the page writes (decision 14). Each
 * write is a command the log records whole; a conversation keeps the prompt
 * it started with, so what is saved here reaches new conversations.
 */
export function PromptsPanel() {
  const { token } = useSession();
  const { prompts, problem: unlisted } = usePrompts();
  const [chosen, setChosen] = useState<{ from: ListedPrompt["from"]; name: string }>();
  // The text being written, until it is saved or put back; `undefined` shows what is saved.
  const [draft, setDraft] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [naming, setNaming] = useState("");
  const [problem, setProblem] = useState<string>();

  const shown =
    prompts.find(({ from, name }) => from === chosen?.from && name === chosen?.name) ??
    prompts.find(({ from, name }) => from === "yours" && name === DEFAULT_PROMPT) ??
    prompts[0];
  const yours = shown?.from === "yours";
  // `code` and `chat`, a side's default each, are reset rather than deleted (ADR-0054, decision 20).
  const resets = shown !== undefined && stockTemplateOf(shown.name) !== undefined;
  const text = draft ?? shown?.text ?? "";

  function choose(prompt: { from: ListedPrompt["from"]; name: string }): void {
    setChosen(prompt);
    setDraft(undefined);
    setConfirming(false);
    setProblem(undefined);
  }

  async function send(command: Command): Promise<boolean> {
    const result = await sendCommand(token, command);
    setProblem(result.ok ? undefined : result.problem);
    return result.ok;
  }

  async function save(): Promise<void> {
    if (shown === undefined) return;
    if (await send({ kind: "save_prompt", name: shown.name, text })) setDraft(undefined);
  }

  async function remove(): Promise<void> {
    if (shown === undefined) return;
    // A reset prompt stays shown; a deleted one gives way to the default.
    if (await send(removeCommandOf(shown.name))) {
      choose({ from: "yours", name: resets ? shown.name : DEFAULT_PROMPT });
    }
  }

  async function create(): Promise<void> {
    const name = naming.trim();
    if (!PROMPT_NAME.test(name)) {
      setProblem(BAD_PROMPT_NAME_TEXT);
      return;
    }
    if (await send({ kind: "save_prompt", name, text: "" })) {
      setNaming("");
      choose({ from: "yours", name });
    }
  }

  return (
    <section className="panel" aria-label="Prompts">
      <div className="detail prompts">
        {unlisted !== undefined && <p className="problem">{unlisted}</p>}
        {/* A fixed height of about six prompts, scrolling past them, so the editor below never moves. */}
        <div className="promptgroups">
          {prompts.length === 0 && unlisted === undefined && (
            <div className="emptylist">
              <p>{NO_PROMPTS_TEXT}</p>
              <p className="note">{NO_PROMPTS_NOTE}</p>
            </div>
          )}
          {promptGroupsOf(prompts).map(({ from, prompts: inIt }) => (
            <div key={from}>
              <p
                className="note"
                title={inIt[0] === undefined ? undefined : folderOf(inIt[0].file)}
              >
                {promptFromText(from)}
              </p>
              <ul className="promptlist">
                {inIt.map((prompt) => (
                  <li key={prompt.file}>
                    <button
                      type="button"
                      aria-pressed={prompt === shown}
                      className={
                        prompt.hidden === true || prompt.refused !== undefined ? "hidden" : ""
                      }
                      onClick={() => choose(prompt)}
                    >
                      <span>{prompt.name}</span>
                      <span className="note">
                        {prompt.refused !== undefined
                          ? NOT_USED_TEXT
                          : prompt.hidden === true
                            ? "hidden"
                            : sizeText(prompt.text.length)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="keeprow">
          <input
            aria-label="New prompt's name"
            placeholder={NEW_PROMPT_PLACEHOLDER}
            value={naming}
            onChange={(event) => setNaming(event.target.value)}
          />
          <button type="button" onClick={() => void create()} disabled={naming.trim() === ""}>
            New prompt
          </button>
        </div>
        {shown !== undefined && (
          <div className="promptshown">
            <p className="heading">
              {shown.name}{" "}
              <span className="note">
                · {promptFromText(shown.from)} · {shown.file}
              </span>
            </p>
            {yours && resets && (
              <p className="note">
                {shown.name === DEFAULT_PROMPT ? DEFAULT_PROMPT_NOTE : CHAT_PROMPT_NOTE}
              </p>
            )}
            {!yours && <p className="note">{projectPromptNote(shown.file)}</p>}
            {shown.hidden === true && <p className="note">{HIDDEN_PROMPT_NOTE}</p>}
            {shown.refused !== undefined ? (
              <p className="note">{refusedPromptNote(shown.name, shown.refused)}</p>
            ) : (
              <textarea
                aria-label={`The prompt ${shown.name}`}
                spellCheck={false}
                readOnly={!yours}
                value={text}
                onChange={(event) => setDraft(event.target.value)}
              />
            )}
            {yours && (
              <div className="keeprow">
                <button type="button" onClick={() => void save()} disabled={draft === undefined}>
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setDraft(undefined)}
                  disabled={draft === undefined}
                >
                  Back to what is saved
                </button>
                {!confirming ? (
                  <button type="button" onClick={() => setConfirming(true)}>
                    {resets ? "Reset to the stock template" : "Delete"}
                  </button>
                ) : (
                  <span className="confirm">
                    {resets ? RESET_CONFIRM_TEXT : deleteConfirmText(shown.name)}
                    <button type="button" onClick={() => void remove()}>
                      {resets ? "Reset" : "Delete"}
                    </button>
                    <button type="button" onClick={() => setConfirming(false)}>
                      Keep it
                    </button>
                  </span>
                )}
              </div>
            )}
          </div>
        )}
        {problem !== undefined && <p className="problem">{problem}</p>}
        <p className="note">{PROMPTS_NOTE}</p>
      </div>
    </section>
  );
}
