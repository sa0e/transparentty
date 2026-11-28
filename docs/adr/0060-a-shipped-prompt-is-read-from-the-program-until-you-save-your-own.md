# ADR-0060: A shipped prompt is read from the program until you save your own

**Status:** Accepted
**Date:** 2026-11-27
**Deciders:** Project owner

## Context

On 2026-11-27 the owner asked what "Back to what is saved" did in the Prompts panel, then why `code` was listed twice, under "yours" and under "stock, read only". From a reset state they made a profile on the default `code`, started an agent, and saw "yours · code" appear. Their words: "I would expect an entry to never be listed here because I'm just using the default prompt", and "unless I explicitly created a new prompt, … nothing would be on disk".

What the code held:

- **A shipped prompt was written as a file when it was missing** ([ADR-0030](0030-the-system-prompt-is-a-chosen-prompt-file-and-an-agent-names-one.md), decision 2). `code.md` and `chat.md` were written when a conversation started, and the six harness prompts when each was first needed. `readPrompt` read only files.
- **The Prompts panel listed the stock templates too, read only** ([ADR-0059](0059-finished-subagents-leave-the-lists-a-session-is-titled-by-its-first-turn-and-prompts-show-their-type.md), decision 5). So an unedited default showed twice, with the same text.
- **Your file of a shipped prompt was reset, never deleted** (ADR-0059; ADR-0054, decision 20). The harness refused such a `delete_prompt` as `stock_prompt`. On an unedited prompt "Back to what is saved" and "Reset to the stock template" gave the same text back.
- **A changed stock template never reached a file already written** (ADR-0055, Consequences).

## Decision

The owner's expectation is the decision. They had no preference on the three questions that followed, so each took the recommended option.

1. **The program writes a prompt's file only when the user saves one.** This replaces ADR-0030's decision 2.
2. **A shipped prompt is read from the program while no file of its name is.** `readPrompt` gives the project's file, else yours, else the stock template, which has no file. All eight shipped prompts follow the rule, not only `code` and `chat`.
3. **What was sent stays recorded.** The system prompt's part carries the full text, and has no `file` when the prompt is the program's own. The terminal says "from the program's stock prompts"; the page says "the program's stock prompt, no file".
4. **A stock prompt is edited in place, and saving it makes it yours.** Save sends `save_prompt` under its name; the entry then shows under "yours", and the stock entry turns read only, saying yours is used in its place.
5. **Your file of a shipped name is deleted like any other.** The stock prompt is then read again. This replaces "reset, never deleted": the `stock_prompt` refusal, "Reset to the stock template" and its confirm are gone.
6. **Files already on disk are left alone.** The program never deletes a file of the user's on its own. One that says what the stock prompt says is marked so, and Delete removes it.
7. **"Back to what is saved" is renamed "Discard changes"**, in the Prompts and Profiles editors.
8. **The picker offers the stock agent prompts no file replaces**, under "stock", so `code` and `chat` can be named with nothing on disk.

What was built:

- `src/prompts/prompts.ts`: the eight `ensure…Prompt` functions are gone; `readPrompt` falls back to `stockTemplateOf`. `PromptFile.file` and `SystemPart.file` are optional.
- `src/main.ts`: nothing is written when a conversation starts or a harness prompt is needed, and `delete_prompt` takes a shipped name.
- `prompt_file_written` is no longer recorded. Its type and the terminal's line for it stay, for logs written before this.
- `gui/src/prompts.ts`: `replacedBy`, `offeredStockOf`, `sameAsStock`; a stock entry says whose file replaces it. `removeCommandOf` is gone.
- `gui/src/prompts-panel.tsx`: with no file of yours, the stock `code` is the one chosen; Save and Discard changes on a stock prompt no file replaces; Delete on every prompt of yours.

## Options considered

How a shipped prompt is made yours:

| Option                                  | For                                  | Against                                        |
| --------------------------------------- | ------------------------------------ | ---------------------------------------------- |
| **Edit the stock entry, Save (chosen)** | One step; nothing written until Save | The stock entry is read only once yours exists |
| A Customise button that copies first    | The stock entry is always read only  | A file on disk before a word of it has changed |

Which shipped prompts:

| Option                 | For              | Against                                   |
| ---------------------- | ---------------- | ----------------------------------------- |
| **All eight (chosen)** | One rule         | None seen                                 |
| Only `code` and `chat` | A smaller change | Six files still appear in "yours" unasked |

Files written before this:

| Option                                  | For                                       | Against                                          |
| --------------------------------------- | ----------------------------------------- | ------------------------------------------------ |
| **Left; marked when the same (chosen)** | The program deletes nothing of the user's | The owner deletes each once, by hand             |
| Removed at start when the same          | A clean list at once                      | A file of the user's deleted without being asked |

## Trade-off analysis

ADR-0030 wrote the file so that every word the model is told sits in a file the user can see and change. The Prompts panel now shows the same words without a file, and the log records the text sent, so the file added only a second copy. Leaving it out removes the twin entry, the reset rule and one refusal. The price is that a stock prompt the user never changed now follows the program: a new version's template reaches them at once, where a written file kept the old text.

## Consequences

- A new install's prompts folder is not made until the user saves a prompt.
- An improved stock template reaches every user who has not saved their own of that name, at the next conversation. One who has saved theirs still never sees it, and can compare with the stock entry, or delete theirs.
- The owner's folder still holds the files the program wrote. Those never edited show "It says the same as the stock prompt"; the others replace the stock prompt until deleted.
- A file of yours that cannot be read, such as a named pipe at `code.md`, no longer leaves a shipped prompt unfound: the stock one is read, and the part names no file.
- A client that sends `delete_prompt` for a shipped name is no longer refused.

## Not covered

- A notice that a stock template changed in a new version.
- A comparison view of yours against the stock prompt.
