import { useRef, useState } from "react";
import type { Command } from "../../src/core/command.ts";
import {
  DEFAULT_PROMPT,
  PROMPT_NAME,
  promptTypeOf,
  stockTemplateOf,
} from "../../src/core/system-prompt.ts";
import { sendCommand } from "./connection.ts";
import {
  newPromptProblemOf,
  promptSectionsOf,
  type ShownPrompt,
  sameAsStock,
  usePrompts,
} from "./prompts.ts";
import { useSession } from "./session.ts";
import {
  BAD_PROMPT_NAME_TEXT,
  CHAT_PROMPT_NOTE,
  COPY_PROMPT_TEXT,
  DEFAULT_PROMPT_NOTE,
  DISCARD_TEXT,
  deleteConfirmText,
  folderOf,
  HIDDEN_PROMPT_NOTE,
  harnessPromptNote,
  NEW_PROMPT_PLACEHOLDER,
  NEW_PROMPT_TEXT,
  NOT_USED_TEXT,
  newPromptFromText,
  newPromptProblemText,
  PROMPTS_NOTE,
  projectPromptNote,
  promptFromText,
  promptTypeHeading,
  promptTypeNote,
  promptTypeText,
  REPLACES_STOCK_NOTE,
  refusedPromptNote,
  SAME_AS_STOCK_NOTE,
  sizeText,
  stockPromptNote,
} from "./text.ts";

/**
 * Every prompt (ADR-0030), by whom it is for (ADR-0059): an agent's, then
 * the harness's. Each type lists the project's, shown and edited as files;
 * yours, written here, the only files the page writes (decision 14); and the
 * ones the program ships, which have no file and are used as they are. One
 * of those is written in place, and saving it makes it yours; deleting yours
 * brings the stock one back (ADR-0060). Each write is a command the log
 * records whole; a conversation keeps the prompt it started with, so what is
 * saved here reaches new conversations.
 */
export function PromptsPanel() {
  const { token } = useSession();
  const { prompts, problem: unlisted } = usePrompts();
  const [chosen, setChosen] = useState<{ from: ShownPrompt["from"]; name: string }>();
  // The text being written, until it is saved or put back; `undefined` shows what is saved.
  const [draft, setDraft] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [naming, setNaming] = useState("");
  // The stock prompt a new prompt is made from, after Copy into a new prompt.
  const [copying, setCopying] = useState<{ name: string; text: string }>();
  const [problem, setProblem] = useState<string>();
  const nameBox = useRef<HTMLInputElement>(null);

  const sections = promptSectionsOf(prompts);
  const every = sections.flatMap(({ groups }) => groups.flatMap((group) => group.prompts));
  const shown =
    every.find(({ from, name }) => from === chosen?.from && name === chosen?.name) ??
    every.find(({ from, name }) => from === "yours" && name === DEFAULT_PROMPT) ??
    every.find(({ from, name }) => from === "stock" && name === DEFAULT_PROMPT) ??
    every[0];
  const yours = shown?.from === "yours";
  // A stock prompt is written in place until a file of its name replaces it; saving makes it yours (ADR-0060).
  const writable = yours || (shown?.from === "stock" && shown.replaced === undefined);
  // One of the program's own names: deleting yours brings the stock prompt back.
  const shipped = shown !== undefined && stockTemplateOf(shown.name) !== undefined;
  const type = shown === undefined ? "agent" : promptTypeOf(shown.name);
  const text = draft ?? shown?.text ?? "";

  function choose(prompt: { from: ShownPrompt["from"]; name: string }): void {
    setChosen(prompt);
    setDraft(undefined);
    setConfirming(false);
    setCopying(undefined);
    setProblem(undefined);
  }

  async function send(command: Command): Promise<boolean> {
    const result = await sendCommand(token, command);
    setProblem(result.ok ? undefined : result.problem);
    return result.ok;
  }

  async function save(): Promise<void> {
    if (shown === undefined) return;
    // A stock prompt saved is yours from then on, and shown as yours.
    if (await send({ kind: "save_prompt", name: shown.name, text })) {
      choose({ from: "yours", name: shown.name });
    }
  }

  async function remove(): Promise<void> {
    if (shown === undefined) return;
    // One of the program's own names gives way to its stock prompt; another to the default.
    if (await send({ kind: "delete_prompt", name: shown.name })) {
      choose(
        shipped ? { from: "stock", name: shown.name } : { from: "yours", name: DEFAULT_PROMPT },
      );
    }
  }

  async function create(): Promise<void> {
    const name = naming.trim();
    if (!PROMPT_NAME.test(name)) {
      setProblem(BAD_PROMPT_NAME_TEXT);
      return;
    }
    // A name you have would be emptied, and one of the program's own is reset, not made.
    const taken = newPromptProblemOf(prompts, name);
    if (taken !== undefined) {
      setProblem(newPromptProblemText(name, taken));
      return;
    }
    if (await send({ kind: "save_prompt", name, text: copying?.text ?? "" })) {
      setNaming("");
      choose({ from: "yours", name });
    }
  }

  function copy(prompt: ShownPrompt): void {
    setCopying({ name: prompt.name, text: prompt.text });
    setProblem(undefined);
    nameBox.current?.focus();
  }

  return (
    <section className="panel" aria-label="Prompts">
      <div className="detail prompts">
        {unlisted !== undefined && <p className="problem">{unlisted}</p>}
        {/* A fixed height of about six prompts, scrolling past them, so the editor below never moves. */}
        <div className="promptgroups">
          {sections.map((section) => (
            <div key={section.type} className="prompttype">
              <p className="heading">
                {promptTypeHeading(section.type)}{" "}
                <span className="note">· {promptTypeNote(section.type)}</span>
              </p>
              {section.groups.map(({ from, prompts: inIt }) => (
                <div key={from}>
                  <p
                    className="note"
                    title={inIt[0]?.file === undefined ? undefined : folderOf(inIt[0].file)}
                  >
                    {promptFromText(from)}
                  </p>
                  <ul className="promptlist">
                    {inIt.map((prompt) => (
                      <li key={`${prompt.from} ${prompt.name}`}>
                        <button
                          type="button"
                          aria-pressed={prompt === shown}
                          className={
                            prompt.hidden === true || prompt.refused !== undefined
                              ? "hidden"
                              : prompt.from === "stock"
                                ? "stock"
                                : ""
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
          ))}
        </div>
        <div className="keeprow">
          <input
            ref={nameBox}
            aria-label="New prompt's name"
            placeholder={NEW_PROMPT_PLACEHOLDER}
            value={naming}
            onChange={(event) => setNaming(event.target.value)}
          />
          <button type="button" onClick={() => void create()} disabled={naming.trim() === ""}>
            {copying === undefined ? NEW_PROMPT_TEXT : newPromptFromText(copying.name)}
          </button>
        </div>
        {shown !== undefined && (
          <div className="promptshown">
            <p className="heading">
              {shown.name}{" "}
              <span className="note">
                · {promptTypeText(type)} · {promptFromText(shown.from)}
                {shown.file === undefined ? "" : ` · ${shown.file}`}
              </span>
            </p>
            {shipped && (
              <p className="note">
                {type === "harness"
                  ? harnessPromptNote(shown.name)
                  : shown.name === DEFAULT_PROMPT
                    ? DEFAULT_PROMPT_NOTE
                    : CHAT_PROMPT_NOTE}
              </p>
            )}
            {shown.from === "stock" && <p className="note">{stockPromptNote(shown.replaced)}</p>}
            {yours && shipped && (
              <p className="note">
                {sameAsStock(shown) ? SAME_AS_STOCK_NOTE : REPLACES_STOCK_NOTE}
              </p>
            )}
            {shown.from === "project" && shown.file !== undefined && (
              <p className="note">{projectPromptNote(shown.file)}</p>
            )}
            {shown.hidden === true && <p className="note">{HIDDEN_PROMPT_NOTE}</p>}
            {shown.refused !== undefined ? (
              <p className="note">{refusedPromptNote(shown.name, shown.refused)}</p>
            ) : (
              <textarea
                aria-label={`The prompt ${shown.name}`}
                spellCheck={false}
                readOnly={!writable}
                value={text}
                onChange={(event) => setDraft(event.target.value)}
              />
            )}
            {shown.from === "stock" && type === "agent" && (
              <div className="keeprow">
                <button type="button" onClick={() => copy(shown)}>
                  {COPY_PROMPT_TEXT}
                </button>
              </div>
            )}
            {writable && (
              <div className="keeprow">
                <button type="button" onClick={() => void save()} disabled={draft === undefined}>
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setDraft(undefined)}
                  disabled={draft === undefined}
                >
                  {DISCARD_TEXT}
                </button>
                {!yours ? null : !confirming ? (
                  <button type="button" onClick={() => setConfirming(true)}>
                    Delete
                  </button>
                ) : (
                  <span className="confirm">
                    {deleteConfirmText(shown.name, shipped)}
                    <button type="button" onClick={() => void remove()}>
                      Delete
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
