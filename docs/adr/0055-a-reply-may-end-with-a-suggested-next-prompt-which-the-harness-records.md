# ADR-0055: A reply may end with a suggested next prompt, which the harness records

**Status:** Accepted
**Date:** 2026-11-22
**Deciders:** Project owner

## Context

On 2026-11-22, after Chat ([ADR-0054](0054-a-chat-is-a-session-with-no-folder-no-tools-and-its-own-prompt.md)), the owner asked for the prompt box's placeholder, "Explain this stack trace", to become "something way more generic", and added: "we can add to our prompt and make it such that the model is able to suggest our next prompt if it makes sense to do so". The multi-line box and the plainer placeholder were built first, as an increment of their own (`db115a8`).

What the code held:

- **A system prompt is a prompt file the user owns** ([ADR-0030](0030-the-system-prompt-is-a-chosen-prompt-file-and-an-agent-names-one.md)). The stock template is written only when the file is missing, so a change to it reaches no one's edited `code.md`.
- **History is append-only.** A reply is sent back in later requests as it was written.
- **A turn ends on its own in one place in core:** a finished reply that asks for no tools, not stopped.
- **A boss reads its subagent's last reply as the result of its call** ([ADR-0039](0039-a-boss-starts-a-subagent-with-a-tool-call-and-reads-its-last-reply.md)).

## Decision

Decided by the owner, from the brief of 2026-11-22, the first increment's questions and then the second's:

1. **The model is asked in the prompt, not by a tool or a call of the harness's own.** When the user's next step is clear, it ends its reply with it, alone on the last line, as `<next-prompt>…</next-prompt>`.
2. **Only `code.md`'s stock template asks for it, not `chat.md`'s.** It is a section of its own, "The next prompt", after "Your replies".
3. **The harness reads it and records it as an event,** `prompt_suggested {text}`, against my recommendation of reading it in the page alone.
4. **A suggestion is taken by Tab in the empty prompt box, or by a click on Use,** and is then edited or sent. Enter in an empty box sends nothing, as before.
5. **The prompt box sends on Enter and starts a line on Shift+Enter** (decided with the first increment).
6. **Only an agent the user prompts suggests:** a turn a boss prompted records no suggestion, and the boss reads its subagent's last reply with the tag cut off, since it was meant for a user. The subagent's own history keeps the reply as written.
7. **Built in one increment,** against my recommendation of two, the harness and then the page.
8. **A live check follows,** briefed with its cost first, to see whether each provider's model keeps to the tag.

Mine, shown in the brief:

9. **One function reads the tag, `nextPromptOf` in core** (`src/core/next-prompt.ts`), and the page draws with the same one, so the two never disagree. The reply's text, its trailing space trimmed, must end with `</next-prompt>`; the suggestion is what follows the last `<next-prompt>` before it, trimmed. One line of 1 to 300 characters; anything else is no suggestion, and the tag stays in the reply as written.

   _Note, 2026-11-25 ([ADR-0059](0059-finished-subagents-leave-the-lists-a-session-is-titled-by-its-first-turn-and-prompts-show-their-type.md)):_ the session's title is a second tag, `<session-title>`. Both are read by one function, `replyEndOf` in `src/core/session-title.ts`, each at most once and in either order, so a title after a next prompt does not hide the suggestion. `nextPromptOf` reads one tag as before. The page cuts only the tags the log recorded for a round, and a boss reads its subagent's reply with both cut.
10. **The event is recorded under the model call of the reply that ended the turn,** right after its `reply_completed` and before rationing. The core reads the reply's last text block.
11. **The history is not changed.** The reply keeps its tag, so later requests send it back and the model sees what it suggested; the Context panel and the Inspector show it as sent.
12. **The page cuts the tag only from a reply the harness recorded a suggestion for,** and draws a "Suggested … Use" line in its place. The newest turn's suggestion is the prompt box's placeholder until the next prompt.
13. **The terminal prints `[suggests: …]`** on a line of its own.

## Options considered

How the model suggests:

| Option                              | For                                                | Against                                                                              |
| ----------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------ |
| **A tag ending the reply (chosen)** | Almost free: a few tokens of output, one paragraph | A model may skip it or put it elsewhere; the reply carries it in history             |
| A `suggest_prompt` tool             | Structured, checked by a schema                    | A chat has no tools (ADR-0054); a tool call ends the reply and costs another request |
| A call of the harness's own         | The reply stays clean, as Claude Code does         | A request every turn, on a model to choose                                           |

Who reads it:

| Option                       | For                                                         | Against                                              |
| ---------------------------- | ----------------------------------------------------------- | ---------------------------------------------------- |
| **The harness, an event**    | Seen in Events and the terminal; one place decides          | A new kind of event, and core code                   |
| The page alone (recommended) | No harness change; the reply in the log is the whole record | What the page hides is decided where nothing records |

## Trade-off analysis

A tag in the reply costs almost nothing and asks no new machinery of the providers, at the price of trusting the model to keep the form: a reply that does not is drawn as written, so nothing is lost or hidden. Recording the suggestion as an event keeps the page from deciding on its own what part of a reply to hide; the page hides only what the log says was a suggestion. The tag stays in the history, a few tokens a turn, rather than the history being rewritten.

## Consequences

- An agent on the stock `code.md` may end a reply with a next prompt, shown as the box's placeholder.
- The owner's own `code.md`, which holds their edits, does not ask for it until they paste the section in, or reset the file from the Prompts panel.
- A subagent on `code.md` may write the tag; it is recorded for no one, and its boss does not read it.
- **Not covered:** `chat.md`; suggestions from a turn a boss prompted.
- **Checked live on 2026-11-22** ([the note](../research/2026-11-22-next-prompt-live-check.md)): the harness side held on every reply, and the models suggested once in nine final replies, Opus after finding a bug; Gemini never, and Qwen weighed the rule and declined.

## Revisit when

- The live check shows a provider's model does not keep to the tag.
- The owner wants suggestions in chats, or more than one.
