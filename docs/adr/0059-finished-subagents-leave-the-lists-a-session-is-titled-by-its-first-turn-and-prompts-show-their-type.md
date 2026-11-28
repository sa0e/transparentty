# ADR-0059: Finished subagents leave the lists, a session is titled by its first turn, and prompts show their type

**Status:** Accepted
**Date:** 2026-11-25
**Deciders:** Project owner

## Context

On 2026-11-25 the owner sent two notes from using the window: "when subagents are done, they should disappear from the session panel", and "the session tab title should derive from the first turn of the conversation", where the model finds "an appropriate couple word summation" and returns `<session-title>Implement Widget</session-title>`. Shown the plan, they added a third: "we should show all default prompts in the Prompts panel as well, the default system prompts cant be deleted but people can use them as examples. The new harness prompt would be a new type of prompt, so we'd need some way to select a prompt type as either harness or agent?"

What the code held:

- **A subagent had no "done" state** ([ADR-0039](0039-a-boss-starts-a-subagent-with-a-tool-call-and-reads-its-last-reply.md)). After its `delegate` call returned it stayed open and idle. Its boss could speak to it again with `message_subagent`, and the user could prompt it. Only `agent_closed` ended it ([ADR-0057](0057-an-agent-can-be-named-and-closed-for-good.md)).
- **A tab was named** by the user's name, else its first prompt (ADR-0057, decision 16).
- **A tag at a reply's end was already read:** the suggested next prompt ([ADR-0055](0055-a-reply-may-end-with-a-suggested-next-prompt-which-the-harness-records.md)).
- **A stock template reaches only a file written from now on** (ADR-0055, Consequences). The owner's own `code.md`, a project's prompts and a profile's prompt never see a change to it.
- **The harness has prompt files of its own:** `ration.md`, `summary.md`, `output-limit.md`, `relief.md` and `relief-start.md`. Each is written when first needed, and the picker leaves them out ([ADR-0054](0054-a-chat-is-a-session-with-no-folder-no-tools-and-its-own-prompt.md), decision 19).
- **The Prompts panel listed only the files on disk,** grouped as the project's and yours.
  - A harness prompt could be deleted.
  - One not yet written was not listed.
  - New prompt saved an empty file over a prompt of the same name.

## Decision

Decided by the owner, from the plan's two rounds of questions:

1. **A subagent that is done leaves the Session panel and the Monitor**, against my recommendation of the Session panel only. Usage keeps it, since its cost is in the session's sum. Its boss's `delegate` card still opens it.
2. **A subagent being viewed in the Agent panel keeps its row until another agent is chosen** (recommended).
3. **The request for a title is a harness prompt file of its own, `session-title.md`** (recommended). It is added to the system prompt of a new session's first agent, whatever that agent's prompt or profile, chats included.
4. **A prompt's type, agent or harness, is shown and worked out from its name** (recommended). The harness reads its prompts by fixed names, so New prompt always makes an agent prompt.
5. **The defaults are listed as a stock group under each type, read only** (recommended). They are listed even before the harness has written your file. A stock agent prompt can be copied into a new prompt. Your file of a default is reset, never deleted, which is the owner's own rule. _Changed on 2026-11-27 by [ADR-0060](0060-a-shipped-prompt-is-read-from-the-program-until-you-save-your-own.md): a stock prompt is edited in place and saved as yours, and your file of a default is deleted like any other._

Mine, in the plan:

6. **"Done" is a page rule, not an event.** A subagent has a row while any of these holds:
   - its status is not idle: it is working, waiting on the user, retrying, stopping, rationing or summarising;
   - a running call of its boss names it;
   - it is the agent shown.

   `listedAgent` in `gui/src/agent-status.ts` decides this, and `listedRowsOf` in `gui/src/conversations.ts` lays the rows out. A new prompt to the subagent brings its row back. The close confirm counts every open subagent, listed or not (`openSubagentsOf`), because closing the boss closes them all.
7. **The title is recorded as an event, `session_titled {title}`,** under the model call of the reply that ended the turn, just before `prompt_suggested`. It is recorded once a session, only when all of these hold:
   - the user prompted the turn;
   - the agent is not a subagent;
   - the session has no title yet.

   The history keeps the reply as written.
8. **The title is not the session's name.** `summaryOf` and the open session's fold use it as the tab's `title`, in place of the first prompt. The user's name still comes first. Taking the name away shows the title again. No file is written for it.
9. **One reader, `replyEndOf` in `src/core/session-title.ts`, reads both tags,** in core and in the page.
   - It takes each tag at most once, in either order, so a title after a next prompt no longer hides the suggestion.
   - A title is cleaned up as a name (`nameOf`) and must not be empty.
   - The page cuts only the tags the log recorded for a round. Its boss reads a subagent's reply with both tags cut.
10. **The title part goes only to an agent started while the session has no title and no prompt.** That is the start of a new session, and a prompt that starts one.
    - An agent started later does not get it, and neither does a subagent.
    - A split keeps its origin's system prompt as it always has.
    - The part is of kind `prompt`, named `session-title`, so the Context panel draws it as a card under System prompt with no change.
11. **The table of shipped prompts, `STOCK_PROMPTS` in `src/core/system-prompt.ts`,** names each prompt, its template and its type.
    - `HARNESS_PROMPTS`, `stockTemplateOf` and `promptTypeOf` are read from it.
    - The page builds the stock group from it, so `GET /prompts` does not change.
    - The harness refuses a `delete_prompt` that names a shipped prompt, as `stock_prompt`.
12. **New prompt refuses a name you already have, and a shipped prompt's name.** It no longer empties a prompt. Copy into a new prompt names the button "New prompt from code" until a name is given.
13. **The terminal prints `[session title: …]`.** Its note for a written prompt file now names `relief.md`, `relief-start.md` and `session-title.md` for what they are. The first two had been called "what every new conversation is told".

## Options considered

When a subagent is done:

| Option                                      | For                                                 | Against                                                                  |
| ------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------ |
| **Hidden while idle, a page rule (chosen)** | No harness change; `message_subagent` keeps working | The row comes back when the boss speaks to it                            |
| Closed by the harness once its call returns | One meaning: done is closed                         | Breaks `message_subagent`, the owner's "reissuing directives" (ADR-0039) |

Where the request for a title lives:

| Option                                      | For                                                                  | Against                                                                       |
| ------------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| **A harness prompt file (chosen)**          | Reaches every first agent: your `code.md`, profiles, chats; editable | About 70 tokens on that agent's every request, cached                         |
| A section in the stock `code.md`, `chat.md` | As the next prompt is                                                | Your own `code.md` and every profile's prompt never ask until you paste it in |
| A call of the harness's own                 | The reply stays clean; every model answers                           | One more billed request a session; not the owner's design                     |

How a prompt's type is set:

| Option                            | For                                              | Against                                                               |
| --------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------- |
| **Shown, from its name (chosen)** | Nothing to choose; the harness's names are fixed | No variants of a harness prompt                                       |
| Chosen on New prompt              | Variants of a harness prompt                     | A picker per job in Settings, and its events, for a need not yet seen |

How the defaults show:

| Option                                | For                                               | Against                                                                |
| ------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------- |
| **A stock group, read only (chosen)** | Each default an entry, before its file is written | A longer list                                                          |
| A Yours / Stock toggle beside yours   | A shorter list                                    | A default never used shows only its stock text, hidden behind a toggle |

## Trade-off analysis

Hiding a finished subagent on the page keeps the harness's model of a subagent as it was: open until closed, and able to be spoken to again. The price is a row that comes and goes as the subagent works. A tag in the reply costs a few tokens, and it trusts the model to keep the form. A reply that does not keep it leaves the tab on its first prompt, as before, so nothing is lost. Putting the request in a harness prompt rather than in `code.md` means the owner's edited prompts reach it today, at the price of text the harness adds to one agent's system prompt. That text is shown as its own card and is the owner's to edit. Recording the title as an event, not as the session's name, keeps the user's name the user's, and keeps the log the whole record.

## Consequences

- A new session's tab takes the model's few words once its first turn ends, if the model gives them.
- Every new session's first agent carries `session-title.md` in its system prompt for its whole life, so the model must read "only in that first reply". A model that repeats the tag later shows it in the reply, since only the first is recorded and cut.
- The Session panel and the Monitor show a boss's subagents only while they work. A boss that delegates often no longer fills them.
- The Prompts panel shows eight stock prompts whether or not their files exist, and Reset in place of Delete on your file of any of them.
- `delete_prompt` of a shipped prompt is refused where it was taken before: `code.md` and `chat.md` came back from their templates at the next start, and a harness prompt when it was next needed.
- **Checked live on 2026-11-26** ([the note](../research/2026-11-26-session-title-live-check.md)), on Anthropic's Opus 5.5 only. The harness side held. Opus ended both first replies with a valid tag, in a Code session after three tool rounds and in a chat, and repeated it in neither second reply. Gemini and the endpoint's model were not set up that day.

## Not covered

- A live check that Gemini's model and the endpoint's keep the tag. Opus 5.5's was checked on 2026-11-26 (see Consequences).
- A title for a session reopened from before this change. Its tab keeps its first prompt.
- A way to see the finished subagents in the Session panel, other than their boss's card.

## Revisit when

- A model keeps writing the tag after its first reply. Then the part could be worded again, or later tags cut too.
- The owner wants variants of a harness prompt. Then the type is chosen on New prompt, with a picker per job.
