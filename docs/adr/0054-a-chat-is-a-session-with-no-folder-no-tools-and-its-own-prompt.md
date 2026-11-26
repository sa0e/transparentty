# ADR-0054: A chat is a session with no folder, no tools and its own prompt

**Status:** Accepted
**Date:** 2026-11-22
**Deciders:** Project owner

_Renumbered on 2026-11-22 from 0053, at the owner's word: the Context panel's ADR, written the same day in another session, reached `main` with that number first. The chat's commits, `feebe6d` to `68894d6`, still say "ADR-0053's plan"._

## Context

On 2026-11-22 the owner asked how to start an agent that answers technical questions, beside the coding agent `system-prompt.md` describes, and whether that meant a second prompt and a new name for the first. Shown that a prompt and a profile would do it with no code, they asked instead for "a similar split to what claude does": a Chat | Code switch in the window's bar, Chat being "conversational style question and answers".

What the code held when it was asked:

- **Everything is tied to a folder.** A session has its own folder ([ADR-0034](0034-each-session-has-its-own-folder-and-its-agents-start-from-the-session-panel.md), decision 2), and the one harness works in the open session's folder (decision 7): the file tools, the rules file, `AGENTS.md`, the project's prompts and profiles, and where its sessions are kept.
- **A session without a usable folder already exists, but runs nothing:** one whose folder is gone opens to be read, refusing new work as `folder_gone`.
- **A request with no tools works on all three providers:** each adapter leaves `tools` out when the list is empty.
- **The default prompt is a coding agent's** ([ADR-0030](0030-the-system-prompt-is-a-chosen-prompt-file-and-an-agent-names-one.md), decision 2): "You are a coding agent working with the user in the folder {folder}".

## Decision

Decided by the owner, from the plan and the brief of increment 1:

1. **A chat is a kind of session, not only a layout:** it has no folder, so no file tools, no rules file, no `AGENTS.md`, and none of a project's prompts or profiles. Questions about a project's code stay in Code.
2. **A chat has no tools.** A web tool, if one comes, would be its own decision.
3. **A chat has its own default prompt, `chat.md`,** written from a stock template when it is missing, as `system-prompt.md` is. Code's default is to be renamed `code.md` in a later increment. _Renamed in increment 4 (decision 18)._
4. **A chat's log says it is a chat with an event of its own, `chat_opened {session}`,** recorded where a session records its folder's `tools_available` and `rules_available`: when the chat is opened, new or saved.
5. **A chat starts from no profile:** each chat chooses its own model, as any agent can at its start. A `start` or split that names a profile in a chat is refused.
6. **The switch is in the window's bar, right after the name,** so the pills beside it can change width without moving it (increment 2). _Built in increment 2 (2026-11-22), by the owner's answers: the side pressed is the open session's kind, as its log says, never a state of the page's own; a click on the other side opens the session of that side used last, or a new one when it has none (the recommended option); nothing is remembered, so the window starts on Code as the harness does (against my recommendation of reopening on Chat); Profiles stays on the rail on both sides, while a chat's rail drops Rules and Tools, a sheet open for one of them hidden in a chat and shown again back on Code (against my recommendation of hiding Profiles too). Mine: the strip and the closed sessions list one side only, ending with New chat or New session; the switch's refusal shows under the strip, as a tab's does; in a chat the Session panel says it has no folder, offers no profile, and names `chat` as the default prompt. Tried in the browser pane with a stand-in._
7. **Built in one increment,** the harness side, against the split into two I recommended.

Mine, shown in the brief:

8. **The command is `new_chat`,** taken as `new_session` is: it closes the open session and opens a chat with no file until its first conversation. `open_session` opens a saved chat as it opens any session.
9. **Chats are kept under `chats/` in the sessions folder.** A project's place there is always `name-<hash>`, so the name cannot meet one. The list of sessions marks each chat `chat: true`.
10. **One refusal says why a chat cannot do something, `in_chat`:** choosing a folder for it, opening its folder in the file manager, or naming a profile in it.
11. **In a chat, `{folder}` is left as written,** having nothing to stand for; `{date}` and `{platform}` are filled.
12. **A chat lists and reads your prompts only.** The harness's own calls (rationing, summaries, relief) work in a chat as in a session, so a long chat is summarized as any session is.
13. **A new session started from a chat works in the folder used last,** as a new session does after another.
14. **The terminal stays Code only** (ADR-0034, decision 12).

Decided by the owner in increment 3's brief, each the recommended option but the last:

15. **Each side keeps an arrangement of panels of its own,** in the window's storage, the coding sessions' under the key there always was. A chat opens with the Chat panel on the left, the Agent in the middle with History behind it, and a column on the right with Monitor in front of Inspector, Usage and Events; Calls and Context-old start closed, in the Panels menu still. Reset layout resets the side shown.
16. **On the Chat side the Session panel is titled Chat,** in its tab and in the Panels menu.
17. **A chat's first prompt starts its agent:** with no agent yet, the Agent panel offers a model and a prompt box, and Send starts the agent on that model, then sends it the prompt, as two commands each recorded. This makes an exception, for chats, to ADR-0034's decision 4; a chat's New agent in the Chat panel still offers a prompt, an effort and a cache lifetime. The owner chose it for this increment, against my recommendation of an increment of its own.

Mine, shown in the brief: the docking area is drawn once the log says which side the open session is on, `chat_opened` or the folder's `tools_available`, among its first events, so no side's arrangement is restored for the other, nor saved over it. _Built in increment 3 (2026-11-22) and tried in the browser pane with a stand-in: a first chat opened in its arrangement, its first prompt started its agent and was answered, Events closed on Chat stayed closed there while Code kept its own, and Reset layout brought Chat's back._

Increment 4's, the rename and the picker. Decided by the owner before ADR-0054 was written, the rename to `code.md` (2026-11-22), and in increment 4's brief, each the recommended option:

18. **Code's default prompt is `code.md`, no longer `system-prompt.md`.** When the harness starts, the user's `system-prompt.md` is moved to `code.md`, the user's edits with it, only while `code.md` is missing; the move is recorded in the first log as `prompt_moved {from, to}`, as `profiles_moved` records the move of the profiles folder. The old name, where no prompt is called it, is read as `code`, so a profile or a client naming `system-prompt` gets `code`, and `system_prompt_set` records `code` and its file. Profile files are not rewritten, and a project's `.transparentty/prompts/system-prompt.md` is left alone, an ordinary prompt there; a profile naming `system-prompt` still finds it.
19. **The picker offers no prompt the harness itself sends:** `ration`, `summary`, `output-limit`, `relief` and `relief-start`, the project's as well as yours. The Prompts panel lists them as before, the place they are edited; setting them apart under a heading of their own was offered and not taken.

    _Note, 2026-11-25 ([ADR-0059](0059-finished-subagents-leave-the-lists-a-session-is-titled-by-its-first-turn-and-prompts-show-their-type.md)):_ the owner asked for it this time. The Prompts panel lists Agent prompts and Harness prompts under headings of their own, each with a stock group, read only, of the prompts the program ships. `session-title` joins the harness's prompts.
20. **`chat` is reset, not deleted, in the Prompts panel,** as `code` is: Reset saves its stock template over it, so it never leaves the list.

    _Note, 2026-11-25 ([ADR-0059](0059-finished-subagents-leave-the-lists-a-session-is-titled-by-its-first-turn-and-prompts-show-their-type.md)):_ every prompt the program ships is now reset, not deleted, the harness's too, and the harness refuses a `delete_prompt` naming one as `stock_prompt`.

_Built in increment 4 (2026-11-22). An older build run after the move finds no `system-prompt.md` and writes the stock one again, so its conversations start from the stock text until this reaches `main`; the edits stay in `code.md`._

## Options considered

What a chat is:

| Option                                | For                                                      | Against                                                       |
| ------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------- |
| **A session with no folder (chosen)** | No folder to choose, no tools offered; one list per kind | A third state beside a folder that works and one that is gone |
| A layout over a coding session        | No harness change                                        | A coding agent in a folder behind a page that looks like chat |
| A profile with deny rules, in Code    | No code at all                                           | Still a folder and a coding prompt; the rules only forbid     |

How the log says it:

| Option                           | For                                       | Against                                                |
| -------------------------------- | ----------------------------------------- | ------------------------------------------------------ |
| **`chat_opened` (chosen)**       | Explicit; easy to find when reading a log | One more event kind                                    |
| `tools_available` with no folder | No new kind                               | Implicit; every reader of `folder` must cope with none |

## Trade-off analysis

Making a chat a kind of session reuses everything a session has: the log, the file, the turns, splits, summaries and every panel that reads them, so a chat is as visible as any agent. The price is a third state for the open session, a chat, beside a folder that works and one that is gone, which every command that needs a folder must now tell apart; `in_chat` names it where it matters.

## Consequences

- A conversation can be had without a folder, its every request recorded and shown as any other.
- The sessions folder holds a place, `chats/`, that is no project's.
- `system-prompt.md` stops being the only default: a conversation that names no prompt is told `chat.md` in a chat. Since increment 4 Code's default is `code.md` (decision 18).
- **Not covered:** turning a chat into a session, a web tool, chats from the terminal. The page (increment 2), Chat's own arrangement of panels (increment 3) and the rename to `code.md` (increment 4) are built. A chat was checked live on all three providers in increment 5 ([the note](../research/2026-11-22-chat-live-check.md)).

## Revisit when

- A chat needs a tool, such as reading the web.
- A chat's answer should become work in a folder: then a way to carry a chat into a session.
