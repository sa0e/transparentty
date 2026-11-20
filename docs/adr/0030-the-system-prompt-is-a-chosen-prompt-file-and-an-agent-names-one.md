# ADR-0030: The system prompt is a chosen prompt file, and an agent names one

**Status:** Accepted
**Date:** 2026-11-15
**Deciders:** Project owner

## Context

Milestone 9, the system prompt, project instructions and agent definitions, follows Milestone 8. The owner opened its design discussion on 2026-11-15 with "Let's start the Milestone 9 design discussion", right after closing Milestone 8.

What the code and the documents held when the discussion began:

- **A request can carry a system prompt, and none does.** `ModelRequest.system` exists; Anthropic's adapter sends it as the top-level `system`, the OpenAI-compatible adapter as a first message with the role `system` ([ADR-0002](0002-ports-and-adapters-with-canonical-messages.md)); the Context panel's outline reads it ([ADR-0012](0012-context-panel-reads-an-outline-the-agent-records.md)). Nothing sets it, so the model is told nothing but the tools and the conversation: not its folder, not the date, not the user's instructions.
- **The owner's agents** ([`investigate.md`](../investigate.md), placed in this milestone on 2026-11-13; "Direction: agents you keep" in `architecture.md`): persistent agents with "a description and purpose", managed in "a separate panel or list", each with "a separate agent-memory.md file somewhere on disk" that the agent adds to when it is given an assignment.
- **The system prompt is covered by a reasoning block's signature,** as the tools and every earlier message are ([ADR-0013](0013-history-is-worked-out-from-the-event-log.md), [ADR-0018](0018-a-removal-is-an-event-and-its-cost-is-shown-before-it-is-made.md), [ADR-0024](0024-an-edit-is-a-new-version-of-an-item-made-between-turns.md)). Milestone 8's live check confirmed it for the tools: a changed tool description drops the reasoning, or the request is refused ([the note](../research/2026-11-15-resume-probe.md)).
- **The desk expects more piles** ([ADR-0020](0020-the-context-is-drawn-as-a-desk.md), decision 10), the system prompt among them, each item named by an id.
- **Left here by earlier decisions:** rules of the user's own across projects ([ADR-0026](0026-rules-decide-a-call-by-its-tool-and-main-argument-and-name-themselves.md)); whether a named scope keeps its own sessions ([ADR-0027](0027-a-session-is-the-event-log-on-disk-resumed-by-appending.md)).
- **opencode,** read on 2026-11-15 ([the note](../research/2026-11-15-opencode-comparison.md)), finds project instructions by walking up from the folder, watches them, and sends a diff when they change mid-session.
- **The owner's rule:** no command line; every option has a page counterpart, eventually ([ADR-0028](0028-sessions-are-opened-from-the-page-and-the-app-opens-with-none.md), decision 8).

The brief proposed a system prompt of up to five parts: the program's own, the user's across projects, the project's, an agent's purpose and its memory. The owner answered the first question with a design of their own: "We should have a 'prompts' directory and inside there we have at least one file that is required. system-prompt.md if the user deletes it, we'll re-create it from a stock template design that we'll come up with, but if the user edits it, the edits stick. Here the user can add whatever prompts they want and choose to start new conversations with them?" Three questions followed from it.

## Decision

Decided by the owner:

1. **A prompt is a whole system prompt in a Markdown file of a `prompts` folder.** Its name is the file's name without `.md`.
2. **`system-prompt.md` is required.** When it is missing, the program writes it from a stock template, which this milestone designs; once the user has edited it, their edits stand. The program's own part of the system prompt is that template: there is no hidden text of the program's. _Built in increment 1 (2026-11-15): the draft template, which the owner took "now" to "fix later", is `STOCK_TEMPLATE` in `src/core/system-prompt.ts`; it is written, mode 600, whenever a conversation starts and the user's file is missing, recorded as `prompt_file_written`, and never over a file that is there._
3. **There are two prompts folders: the user's, in their data folder beside the sessions, for every project, and the project's, `.transparentty/prompts/`.** On a shared name the project's wins. _Built in increment 1: the user's is `TRANSPARENTTY_PROMPTS_DIR`, else `$XDG_DATA_HOME/transparentty/prompts`, else `~/.local/share/transparentty/prompts`; the project's is `.transparentty/prompts/`, read first._
4. **A conversation is started with a prompt, chosen beside its model; `system-prompt.md` is chosen first.** The prompt chosen replaces `system-prompt.md` in that conversation: each prompt file is a whole system prompt. _Built in core in increment 1: `start` and `fork` take a `prompt`, a name that cannot be read is refused as `unknown_prompt`, and a split that names none keeps its origin's. Built on the page in increment 2 (2026-11-16): a picker before the first prompt, in New conversation, and beside "Split after this", by the owner's choice of all three; it lists the project's prompts, then yours, a prompt of yours hidden by the project's shown and not chosen, and a split's first choice is its own conversation's prompt._
5. **A project's instructions are `AGENTS.md` at the folder's root,** the name other coding agents read, sent after the prompt when the folder has one.
6. **An agent names a prompt, a provider and model, and a memory.** Its purpose is written once, as a prompt. _Built in core in increment 3 (2026-11-16): `start` and `fork` take an `agent`, given alone, whose prompt, provider and model the conversation takes; its definition as read is recorded as `agent_set` under `conversation_started`, before `system_prompt_set`; a split keeps its origin's agent when it keeps its system prompt, and has none when it names a prompt. Refused as `unknown_agent` or `unusable_agent`. The memory is increment 4._ _Changed on 2026-11-17, at the owner's word ("I don't think a Profile should be locked to a model"): a profile's provider and model are its **preferred model**, taken when the start or split names neither; one named beside the profile replaces it, provider and model together, and a prompt beside it is still refused, the prompt being its purpose. A preference the run cannot use is refused as before when nothing is named, so nothing falls back unseen (ADR-0029); the page's New agent chooses an offered model instead and says so under the list. `agent_set` records the profile as read, its preference in it, and `conversation_started` what answers, so a model changed at start is on the record. By the owner's choices, a profile is chosen in the Session panel's New agent, its prompt fixed there, and the Profiles panel starts no agent any more._
7. **There are two agents folders, the user's and the project's, as for prompts,** the project's winning on a shared name. _Built in increment 3: the user's is `TRANSPARENTTY_AGENTS_DIR`, else beside the prompts; without a data folder only the project's `.transparentty/agents/` exists; `GET /agents` lists both, behind the token, a hidden one marked._
8. **An agent adds to its memory with a tool that only it has, which can only add to its own memory file, and does not ask.** Every addition is an event, shown on the page. _Built in increment 4 (2026-11-16): the tool `remember {note}` is offered only to a conversation whose system prompt holds a memory part, so the tools differ between conversations and each call records the tools its own conversation was offered (`toolsOfferedIn`); it is handed the memory file its conversation recorded and appends the note there, at most 2,000 characters, a blank line after each; it runs without asking, a deny rule still ending it. Its run's own events are the record of each note; there is no event of its own._

Mine, shown in the brief or following from the owner's answers:

9. **The system prompt is put together when a conversation starts, recorded, and then fixed for that conversation.** One event under `conversation_started` holds each part as it was sent, with its source: the prompt with its placeholders filled, `AGENTS.md`, and an agent's memory. A file that changes is used by the next conversation; a conversation already going takes the new text only when asked, from the page, and the earlier reasoning that would no longer fit is shown before. A conversation resumed in a later run keeps its recorded text, so its reasoning stays valid. _Built in increment 1: `system_prompt_set {prompt, parts}` under `conversation_started`, each part `{kind, name, file, text}`; on Anthropic the parts go as one text block each, on the OpenAI-compatible endpoint joined by a blank line, by the owner's choice; "use the new text" for a conversation already going is not built yet._
10. **The stock template has placeholders,** such as `{folder}` and `{date}`, filled when the conversation starts. The filled text is what is recorded and sent. Which placeholders exist is settled in the first increment's brief. _Built in increment 1 with `{folder}`, `{date}` (`Sunday, 2026-11-15`, in the machine's time zone) and `{platform}`, the owner's choice of four offered; `AGENTS.md` is sent as written, unfilled._
11. **A changed system prompt is a change before every reasoning block, as a changed tool list is** (increment 2c): the history keeps the system prompt each call was sent with, and reasoning written under another is left out as `system_changed`. A split keeps its origin's system prompt unless it names another prompt. _Built in increment 1: `systemKey`, `History.systems` and `History.systemAt`, `system_changed` under `while_unchanged`._
12. **Each part is a pile on the desk,** named by the id of the event that recorded it (ADR-0020, decision 10). _Built in increment 1, by the owner's choice over waiting for increment 2: a System prompt pile first on the desk, a tile per part, its file on hover._
13. **An agent's definition is a small JSON file,** checked as strictly as the rules file: its name, a description, the prompt it names, its provider and model. _Built in increment 3: `<name>.json`, its name the file's; `description` and `prompt` required, `provider` and `model` optional (a preference since 2026-11-17, decision 6), a `model` only with a `provider`; every problem given at once. Unlike the rules file, an agent that does not fit stops nothing: it is listed with its problems and cannot start a conversation. Its memory's place is increment 4's._ Its memory is a Markdown file kept in the user's data folder for both kinds of agent (a project agent's under that project's folder there), so no tool and no agent writes into the project's `.transparentty`, which no tool writes (ADR-0026). _Built in increment 5 (2026-11-16): the Agents panel writes your agents from a form, `save_agent` recorded as `agent_saved`, a definition that does not fit refused as `unusable_agent` and not written; `delete_agent` as `agent_deleted`, the memory kept; and any agent's memory whole, `save_memory` as `memory_saved`; a folder that cannot be written refused as `unwritable_agent`. A conversation starts as an agent from the panel alone, and its row in Conversations says "as" the agent; since 2026-11-17 it starts from the Session panel's New agent instead (decision 6)._ _Built in increment 4: `TRANSPARENTTY_MEMORY_DIR`, else beside the prompts; yours at `<name>.md`, a project's at `projects/<the project's folder, named as its sessions'>/<name>.md`; read whole into the system prompt as its last part, `kind: "memory"`, as written; not cut, which waits for Milestone 11._ _On 2026-11-20 a profile gained `rules`, a rule per tool that asks, set in the Profiles panel ([ADR-0046](0046-a-profile-carries-a-rule-for-each-tool-that-asks.md))._
14. **The page writes only the user's folders.** The Prompts and Agents panels create and edit the user's prompts and agents; the project's are listed, marked as the project's, and edited as files. The local server writes files for the first time here, in those folders only, behind the token; its increment reviews that path. _Built for prompts in increment 2 (2026-11-16), by the owner's choices: each write is a command, `save_prompt {name, text}` or `delete_prompt {name}`, recorded as `prompt_saved` with the whole text or `prompt_deleted`; the name is checked by `PROMPT_NAME`, so no write leaves the user's prompts folder; the file is mode 600 in a folder of mode 700; a folder that cannot be written is refused as `unwritable_prompt`, with no event. `GET /prompts` lists both folders, behind the token. The Prompts panel deletes a prompt of yours after a confirm, and resets `system-prompt` by saving the stock template over it, at the owner's word after the try, so it never leaves the list. A prompt emptied to blank space is recorded as a part and not sent, since Anthropic refuses an empty text block; the desk says so._
15. **Not in this milestone:** named scopes, and rules of the user's own across projects. Each needs a folder of the user's, which this milestone makes, so each can follow it.

## Options considered

What the system prompt is made of:

| Option                                                  | For                                                                      | Against                                                        |
| ------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------- |
| **A chosen prompt file, then `AGENTS.md`, then memory** | The owner's design; everything sent is a file the user can read and edit | The program's facts live in a template the user can delete     |
| Five fixed parts, the program's own hidden              | The program's facts always there                                         | A part the user cannot change; two places for the same purpose |
| One file only                                           | Simplest                                                                 | No choice per conversation; no project instructions            |

Where prompts and agents live:

| Option                          | For                                                  | Against                                              |
| ------------------------------- | ---------------------------------------------------- | ---------------------------------------------------- |
| **Both, the project's winning** | Personal ones everywhere; a project can ship its own | Two places to look; the page writes only one of them |
| The user's data folder          | One place, edited from the page                      | A project cannot carry its own                       |
| The project                     | Travels with the repository                          | The same prompt copied into every project            |

How an agent writes its memory:

| Option             | For                                                                        | Against                                |
| ------------------ | -------------------------------------------------------------------------- | -------------------------------------- |
| **A tool, no ask** | The agent keeps its own notes, as the owner described; every addition seen | A model can fill its memory with noise |
| A tool that asks   | Nothing written unseen                                                     | An ask for every note                  |
| The user writes it | No new write path                                                          | Not what the owner described           |

## Trade-off analysis

The owner's design puts every word the model is told in a file the user can see and change, which the transparency principle favours over a part the program keeps to itself; the price is that the program's facts (folder, date) live in a template, filled when a conversation starts, and a user who rewrites `system-prompt.md` can drop them. Fixing the system prompt when a conversation starts keeps the log a true record and every reasoning block valid across runs; the price is that a change to a file reaches a conversation already going only when asked. An agent naming a prompt keeps one place for a purpose, at the cost of agents and prompts depending on each other by name. Keeping memories out of the project keeps `.transparentty` a folder no tool writes.

## Consequences

- Every request of a conversation carries the same system prompt, recorded when the conversation started; the Context panel and the desk show it, part by part.
- The program writes `system-prompt.md` when it is missing, the one file it writes without being asked.
- A conversation can be answered by an agent; its memory grows by a tool of its own, and every addition is an event.
- The local server writes files: the user's prompts and agents, from the page.
- **Tried live on 2026-11-16** (increment 6, [the note](../research/2026-11-16-agents-live-check.md)), on Anthropic only, the owner's endpoint being out of reach: `AGENTS.md` reached the model, an agent's `remember` was offered to it alone and used at once, and a new conversation as the agent answered from its memory.
- **Not covered:** a prompt that includes another; watching files and sending diffs mid-conversation, as opencode does; `AGENTS.md` files in folders below the root or above it; an agent's own tools or rules; sharing agents between machines; named scopes; rules of the user's own across projects.

## Revisit when

- A user wants a change to `AGENTS.md` or a prompt to reach a long conversation without asking.
- Named scopes arrive: whether a scope chooses a prompt and an agent, and keeps its own sessions.
- An agent needs tools or rules of its own.
- Memories grow until they crowd the context: what Milestone 11 compacts.
