# ADR-0028: Sessions are opened from the page, and the app opens with none

**Status:** Accepted
**Date:** 2026-11-15
**Deciders:** Project owner
**Amends:** [ADR-0027](0027-a-session-is-the-event-log-on-disk-resumed-by-appending.md), decisions 7 and 8; the first conversation that C2 increment 1 made at start ([ADR-0021](0021-a-prompt-names-its-conversation-and-a-fork-starts-one.md) left it to that brief)

## Context

Milestone 8's second increment, resume, was briefed on 2026-11-15 with the flags ADR-0027 decision 8 named: `--resume <id>`, `--continue` and `--sessions`. The owner answered with a rule for the whole project, sent while the questions were open: "As a general rule, I don't want to do anything on the command line. Rather, every command line option should have a corresponding GUI option (eventually)."

Asked again, page first, they answered the question of an empty start with a design of their own: "A session shouldn't start when the app opens. That's a problem that we have in the app right now is it defaults to a model and starts a conversation and if I want to pick a different model, I have to already start a new conversation. So the app should have no conversations on open, but we should have tabs representing any previous sessions we had interacted with and we open those when selected in the GUI."

What the code held:

- **A conversation is made at start.** `createTurns` appends a `conversation_started` answered by the first provider set up, and a prompt that names no conversation goes to the first (C2 increment 1). Choosing another model means starting a second conversation.
- **A session is made at start.** Since Milestone 8 increment 1, every run is a session, with its file created once the start's checks pass.
- **One log for the program's whole life.** The turns, the server's stream and the session's file are each wired to it once, in `main.ts`.
- **The page starts over when the stream names another session** (increment 1), so a switch of session in a running agent is already something the page can follow.

When the owner asked how a session differs from a conversation, the answer was the one the code holds. A conversation is one line of prompts and replies, which is what the model is sent, answered by one provider and model. A session is one event log, the record of one sitting, and it may hold several conversations, since a split takes over the beginning of another conversation by its events' ids.

## Decision

Decided by the owner:

1. **The app opens with no session and no conversation.** A session begins when its first conversation is started, with the provider and model chosen for it; its file is made then, with every event before it. _Built in increment 2a (2026-11-15): `createTurns` makes no first conversation, and `main.ts` makes the session's file and takes its lock before a prompt or a `start`. Since 2026-11-23 it does so once the prompt or the `start` is accepted, before either is recorded, so one that is refused begins no session._
2. **Sessions are opened from the page only.** There are no `--resume`, `--continue` or `--sessions` flags for now. Any later flag is the same action as one in the page.
3. **The page shows every saved session of this folder as a tab, newest first, with its conversations nested inside it:** sessions on the outer layer, conversations within. How the nesting is drawn is the page's increment to settle, mockups first. _Built in 2b (2026-11-15), as the mockup drew it: a strip of tabs between the bar and the panels, the owner's choice over one Sessions panel holding a tree; a New session tab first; the open session's tab drawn from the page's own log, so it appears and is titled as the session begins; its conversations listed below it in the Conversations panel, splits nested as before. The tabs are ordered by when each session started, not by when it was last used: opening a session uses it, and its tab would jump to the front under the pointer._ _Changed by [ADR-0034](0034-each-session-has-its-own-folder-and-its-agents-start-from-the-session-panel.md) on 2026-11-16: each session has its own folder, and the strip shows the sessions of every folder, each tab naming its folder._
4. **One session is open at a time.** Selecting another tab closes the open session and opens that one. It is refused while a reply is being written. _In the page (2b), a tab stays clickable while a reply is written, and the agent's refusal is shown under the strip in its own words, rather than a disabled tab that does not say why._
5. **A turn the last run left unfinished is closed when its session is opened,** as if it had been stopped: each reply, ask and tool run left open is ended with the events a stop records, so no view shows it as still going. _Built in 2a (`closeUnfinished` in `src/core/session.ts`): a reply arriving is cancelled after a `cancel_requested` from `session_opened`; a run going ends cancelled; a call that waited or never ran is skipped as `program_stopped`, so the model reads that the program stopped, not the user. A cancelled run's text no longer says "by the user". Since 2026-11-23, by the owner's choice, a relief or a ration left going fails as a stop fails it, with the runtime's abort, and a summary, which has no stop, as `summary_failed` with "The session ended before the summary was written.", which holds after a stop of the program and after a move to another session._
6. **A prompt that names no conversation, with none open, starts a session and a conversation answered by the first provider set up.** The terminal's one-shot `bun run start "a prompt"` keeps working; the page always asks which provider and model answer. _Built in 2a, and in the page in 2b: while the session holds no conversation, "Answered by" stands above the prompt box, and the first Send starts a conversation answered by the provider chosen (`start`), then sends the prompt to it. It offers each provider set up, with the one model `.env` names for it. Any model a provider offers is its own increment (2d), by the owner's answer in 2b's brief, and their suggestion for it: the agent asks each provider for its list of models when the program starts and when a Refresh button beside the picker is pressed, and the page offers them to choose from. Built in 2d, recorded in [ADR-0029](0029-a-conversations-model-is-chosen-from-its-providers-own-list.md): every model a provider lists can be chosen wherever a provider is, the model set in `.env` first._ _Narrowed by [ADR-0034](0034-each-session-has-its-own-folder-and-its-agents-start-from-the-session-panel.md) on 2026-11-16: from the window an agent starts only in the Session panel, and a prompt with none is refused; this decision holds for the terminal only._
7. **Resume is cut in three:** the agent's side, proven with a protocol client; the page, mockups first; and what a resumed conversation may send.
8. **A rule for the whole project:** every command-line option has a page counterpart, eventually. Settings in `.env` were not named by the rule, and are not assumed to be covered.

Mine, and not discussed beyond a sketch:

9. **The list comes from a read-only `GET /sessions`,** beside `GET /events`. Opening is a command, so it is an event in the log. _Built in 2a, behind the token like `/events`, since the list holds first prompts; a test caught it served as a page without the token first. Opening is `{"kind":"open_session","session":"…"}`, refused as `answering`, `already_open`, `unknown_session`, `in_use` or `unreadable_session`, and since 2026-11-23 as `no_lock` when no lock can be taken on it; the session left gets a last event, `session_closed`, which also ends the clients' streams on its log._ _Added in 2b, mine and shown in its brief: `{"kind":"new_session"}` closes the open session as opening one does and starts a new one, with no file until its first conversation; refused as `answering`, or as `already_new` when the open session holds no conversation. Without it, the only way back to a new session after opening a saved one was to start the program again._
10. **Before a session begins, the stream's ids still name one:** an id made at start that no file has yet. Opening a saved session changes it, and the page starts over, as increment 1 built. _Built in 2a._
11. **The terminal prints one line when a session is opened,** and then only what happens from there, so the past is not printed again and stdout keeps only new answers. _Built in 2a: the terminal view takes the session's past in silently (`past`)._
12. **Names** (the command, the events, what `GET /sessions` gives) are settled in the agent's increment's brief.

## Options considered

Where a session is resumed from:

| Option                 | For                                     | Against                                      |
| ---------------------- | --------------------------------------- | -------------------------------------------- |
| **The page only**      | Where the owner works; one way to do it | A script cannot resume                       |
| The page and flags     | Scripts too                             | Two ways to build and to keep alike          |
| Flags first (ADR-0027) | Smallest for the agent                  | Of no use to the owner until the page has it |

When a session begins:

| Option                           | For                                                                 | Against                                                      |
| -------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------ |
| **With its first conversation**  | No empty session files; the model is chosen before anything is sent | A started program has nothing to show until a choice is made |
| At start (ADR-0027, increment 1) | Simplest; every run on record                                       | A run used only to open an old session leaves an empty file  |

What a tab is:

| Option                                  | For                                  | Against                                                        |
| --------------------------------------- | ------------------------------------ | -------------------------------------------------------------- |
| **A session, its conversations nested** | Matches the record; one tab, one log | Two levels to show                                             |
| A conversation                          | One level                            | Two tabs of one session and of two sessions behave differently |
| Every conversation its own session      | Tabs and sessions are one thing      | Splits would have to copy across files (ADR-0021)              |

How many sessions are open:

| Option            | For                               | Against                                   |
| ----------------- | --------------------------------- | ----------------------------------------- |
| **One at a time** | One log, one stream, one lock     | Another session waits while one answers   |
| Several together  | Sessions answer in the background | The agent holds several logs; much larger |

## Trade-off analysis

The owner's design removes two things the program did on its own at start, a conversation with the first model and a session file, and puts both choices in the page. That fixes the reported problem: the model is chosen before the first prompt, not after. Keeping sessions and conversations as two levels, nested, keeps splits working as they do. Opening one session at a time keeps the agent to one log, one stream and one lock, at the cost of a session that waits while another answers. Dropping the flags gives up resuming from a script, which no one has asked for.

## Consequences

- A started program shows no conversation until one is started, or a saved session is opened.
- The program can change its session while it runs. The turns, the server's stream and the session's file are rebuilt for each session opened.
- `main.ts` and the turns no longer make a first conversation at start; a prompt that names none starts one only when none is open.
- ADR-0027 decision 7 ("every run is a session") becomes "every sitting that starts a conversation is a session", and decision 8 (the flags) is replaced by decision 2 here. The page's sessions move from increment 5 to the page's increment of resume.
- **Not covered:** several sessions open together; closing or deleting a session's tab; renaming a session; a page counterpart for settings in `.env`. _Closing and deleting are built since 2026-11-16, asked for by the owner ("how do we close session tabs?") after the run to Milestone 11, every answer the recommended one: a tab's close mark moves the session's file into `archived/` in the project's sessions folder, so every browser and later run sees the same strip and nothing is lost; a "Closed" menu at the end of the strip reopens one, or deletes its file for good after a confirm; closing the open session's tab opens a new session first, refused while a reply is written, and one another run has open is refused as `in_use`; trying rules leaves closed sessions out. The commands `close_session`, `reopen_session` and `delete_session` are recorded as `session_archived`, `session_unarchived` and `session_deleted`; `GET /sessions/closed` lists the closed ones._ _Renaming a session is built since 2026-11-25, in [ADR-0057](0057-an-agent-can-be-named-and-closed-for-good.md): its name is kept in a file beside the session's, `<session>.name`, which moves and goes with it._

## Revisit when

- Several sessions are wanted at once, such as one answering while another is read.
- The tab strip grows too long to use.
- A script needs to resume a session.
