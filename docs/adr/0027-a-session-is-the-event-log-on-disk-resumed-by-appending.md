# ADR-0027: A session is the event log on disk, resumed by appending

**Status:** Accepted
**Date:** 2026-11-15
**Deciders:** Project owner

## Context

Milestone 8, sessions, follows Milestone 7. The owner opened its design discussion on 2026-11-15 with "Let's start the Milestone 8 design discussion", right after closing Milestone 7.

What the code and the documents held when the discussion began:

- **The log lives in memory only.** `createEventLog` in `src/core/event-log.ts` keeps every event in an array. When the program stops, every conversation is gone. A known debt says so, and adds that request bodies grow with the square of the number of turns.
- **The history is worked out from the log** ([ADR-0013](0013-history-is-worked-out-from-the-event-log.md)). Its consequences already say that resuming is loading a log and working out its history. `architecture.md`, in "One turn, end to end", says the event log is the record and Milestone 8 writes it to disk.
- **Earlier decisions left questions here:**
  - [ADR-0007](0007-graphical-interface-in-web-technology.md): the in-memory log and the session log should end up as one thing with two storage choices.
  - [ADR-0008](0008-agent-event-envelope-and-event-log.md): what bounds the log, whether repeated request bodies are stored once, and how an id is qualified across sessions.
  - [ADR-0009](0009-local-protocol-and-its-security-boundary.md), [ADR-0010](0010-gui-in-react-served-by-the-agent.md) and [ADR-0021](0021-a-prompt-names-its-conversation-and-a-fork-starts-one.md): a log identity, so that a client can tell a restarted agent from a dropped connection, and a stale `Last-Event-ID` is caught.
  - [ADR-0011](0011-panel-workspace-with-dockview.md): the page's arrangement may move to the agent.
  - [ADR-0026](0026-rules-decide-a-call-by-its-tool-and-main-argument-and-name-themselves.md), decision 4: trying a rule against past decisions, which the owner placed here.
- **The landscape check of 2026-11-11** found session records built for resume, not replay. Claude Code keeps JSONL transcripts in a format it calls internal. Replaying a proposed rule over recorded sessions was found in no vendor product.
- **Anthropic's signed reasoning covers the tools offered,** as a set sorted by name (the provider's guide, read for C3). A conversation resumed with other tools would carry reasoning that no longer fits.
- **A call's main argument is not in the log.** The tool works it out (`Tool.target`), and only the decision is recorded. Without it, a rule cannot be tried against a past call.

## Decision

Decided by the owner, each the recommended option:

1. **Sessions are kept in the user's data folder, outside the project:** `$XDG_DATA_HOME/transparentty/sessions/<project>/`, by default `~/.local/share/transparentty/sessions/<project>/`, settable with `TRANSPARENTTY_SESSIONS_DIR`. A session never lands in a repository by accident, and no tool can reach it. _Built in increment 1 (`src/session/session-file.ts`, 2026-11-15). A project's folder is its name and six characters of a hash of its path, `transparentty-3f2a9c`, by the owner's choice. With none of the three settings, the start is refused with the reason._
2. **Resuming continues the same file.** The run loads the session and appends to it, and event ids go on from where they stopped. One session is one file, however many runs it spans. _Built in increment 2a: the file is opened again and cut back to its whole lines, and the log goes on from its last id (`createEventLog(clock, past)`)._
3. **Everything goes to disk, request bodies whole.** The Inspector of a resumed session shows every old request exactly as sent. Sizes are shown, and storing bodies once is revisited if files grow too large.
4. **A proposed rule is tried in the Rules panel,** against this folder's saved sessions. It shows which saved calls the rule would have decided, and how that differs from what happened, call by call. _Built in core and on the protocol in increment 4 (2026-11-15), each answer the recommended one: `tryRules` (`src/core/try-rules.ts`) decides every call of a session's log again under a whole proposed rule set, in the order a live call is decided, and sets it beside what happened (ran, a rule, you, nobody, or never decided); a row differs when the outcome would (runs, allowed, denied, asked). `POST /rules/try`, behind the token and read-only, checks the rules as strictly as the file (`checkRules`) and answers with every saved session that holds a call. The panel is increment 5._ _The panel's Try built in increment 5, each answer the recommended one: the proposed rules written as the rules file's text, starting as the rules in force; only the calls that would come out otherwise listed, with Show every call; grouped by session, newest first; no link from a row to its call. A call that was stopped and would go through is marked._

Shown and not objected to:

5. **A session file is JSON Lines:** one event a line, appended as the event is recorded. A crash loses at most the line being written. A half-written last line is left out when the file is loaded, and the load says so. _Built in increment 1: each line written synchronously as the event is appended. The file opens only once the start's checks have passed and then writes the events before, so a refused start leaves no file. If a write fails, writing stops and `session_write_failed` records why, and the run goes on in memory (the owner's choice)._
6. **Files are readable by the user alone:** mode 600, folders 700. The log never holds a key or the token, but it holds what the tools read and what commands printed.
7. **Every run is a session with an id,** made of the time and a few random characters, such as `2026-11-15T14-05-09-k3f9`, and recorded on a start event. The server's event ids carry the session, so that a client with an id from another session is caught. _Built in increment 1: `2026-11-15T15-57-18Z-isip`, the time in UTC and four random characters, on `session_started`. The stream's ids are `<session>/<id>`, by the owner's choice; a `Last-Event-ID` from another session starts the client at the first event, and the page then starts over with a fresh store (the owner's choice)._ _Amended by [ADR-0028](0028-sessions-are-opened-from-the-page-and-the-app-opens-with-none.md): the app opens with no session, and a session begins with its first conversation._
8. **The command line:** `--resume <id>`, `--continue` for this folder's newest session, and `--sessions` to list them. _Replaced by [ADR-0028](0028-sessions-are-opened-from-the-page-and-the-app-opens-with-none.md): sessions are opened from the page only, as tabs, by the owner's rule that every command-line option has a page counterpart._
9. **A resumed run records its start events again:** the providers, the tools and the rules, since any of them may have changed between runs.
10. **One run per session at a time,** enforced by a lock file. A second run on the same session is refused, with the reason. _Moved to increment 2, where a resume first puts two runs on one file; in increment 1 a fresh id cannot collide, and the file is created only if it is not there._ _Built in increment 2a: `<id>.lock` holds the process's id, a lock whose process is gone is taken over, and the lock is given back on exit and on SIGTERM._
11. **Nothing is deleted automatically.**
12. **A change in the tools offered counts as a change before every reasoning block.** A conversation resumed with other tools sends none of its earlier reasoning to Anthropic, rather than reasoning the provider would refuse. _Built in Milestone 8 increment 2c (2026-11-15): the history keeps the tools offered when each call was made (`toolsKey`: each tool's name, description and input schema, in the order of their names, compared by content, so a session that lists the same tools again changes nothing), and reasoning written under other tools is left out as `tools_changed` under `while_unchanged`, by the owner's choice a reason of its own, which the Context panel names "written when other tools were offered". A changed setting is enough: `run_command`'s description holds its time limit. It rests on the provider's guide; the owner put a probe of it in increment 3, the live check._ _Confirmed live on 2026-11-15, increment 3 ([the probe](../research/2026-11-15-resume-probe.md)): with `run_command`'s time limit changed, the provider dropped the earlier reasoning when asked to and refused the request otherwise, its error naming "The `tools` list differs from the one this block was created with"; the same tools in reverse order dropped nothing._ _Milestone 9 extends the rule to the system prompt, as `system_changed` ([ADR-0030](0030-the-system-prompt-is-a-chosen-prompt-file-and-an-agent-names-one.md), decision 11)._
13. **Every call records its main argument** when it is worked out, so that a rule can be tried against it later. _Built in increment 4 as an event of its own, by the owner's choice: `call_target {item, name, target}` under the model call, for every call whose tool has a main argument, before anything is decided, a command's text masked. A call saved before it has its argument read from its input, tidied with links not followed, and marked so._
14. **The increments, in this order:**
    1. the log on disk;
    2. resume; _cut in three by [ADR-0028](0028-sessions-are-opened-from-the-page-and-the-app-opens-with-none.md): the agent's side, the page, and what a resumed conversation may send;_
    3. a live check of resume on Anthropic, approved first;
    4. every call's main argument recorded, and trying a rule in core;
    5. the page, briefed with mockups first; _its list of sessions moved to resume's page by ADR-0028._

    They are listed in `architecture.md`.

Mine, and not discussed beyond a sketch:

15. **Names:** the start event's name, how the server's event id carries the session, the lock file's form, and how `<project>` names a folder are each settled in their increment's brief.
16. **The page's arrangement stays in the browser** (ADR-0011): a session does not need it.
17. **A conversation whose provider is not set up when it is resumed** is refused with the reason, as a conversation naming an unknown provider is today. _Built in 2c, the owner's choice: a prompt, or a split that names no provider, is refused as `provider_not_set_up`, and a split that names one goes on; the Conversation panel says so above the prompt box. A conversation whose model its provider no longer lists is sent as it is, by the owner's choice, and the provider's answer is recorded._

## Options considered

Where sessions are kept:

| Option                     | For                                                          | Against                                                            |
| -------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------ |
| **The user's data folder** | Never in a repository by accident; out of every tool's reach | Not beside the project; a moved project leaves its sessions behind |
| In the project             | Easy to find; moves with the project                         | Must be kept out of git; the read tools could read old sessions    |

What resuming does:

| Option                     | For                                                   | Against                                                       |
| -------------------------- | ----------------------------------------------------- | ------------------------------------------------------------- |
| **Continue the same file** | One session, one file; ids go on; a client can follow | A session changes after it was first written                  |
| A new session from a copy  | Every session file stays as it was first written      | Every resume doubles the file; a fork across runs, every time |

What goes to disk:

| Option                     | For                                                  | Against                                                        |
| -------------------------- | ---------------------------------------------------- | -------------------------------------------------------------- |
| **Everything**             | The log is the record, as the guiding principle says | Files grow with the square of the turns                        |
| Request bodies left out    | Much smaller files; the history still resumes        | Old requests are gone from the Inspector and the Context panel |
| Request bodies stored once | Small and complete                                   | A store of its own to design and to get right                  |

Where a rule is tried:

| Option              | For                                                     | Against                      |
| ------------------- | ------------------------------------------------------- | ---------------------------- |
| **The Rules panel** | Beside the rules; each differing call shown on the page | Needs the page               |
| The command line    | Scriptable; no run needed                               | A report to read, not a view |
| Both                | Either way                                              | One more increment           |

## Trade-off analysis

The owner chose the recommended option in all four questions. Keeping sessions outside the project gives up having them beside it, and buys files that cannot be committed by accident or read by the model. Continuing the same file keeps one session one file and lets a client follow a resumed run, at the cost of a file that is not frozen once written. Writing everything keeps the log a full record, as the guiding principle asks, and accepts files of tens of megabytes for long sessions, with a way back if that grows too large. Trying a rule in the Rules panel puts the answer beside the rules it is about.

## Consequences

- A conversation outlives the program. Stopping and starting again with `--continue` picks it up where it was.
- Every event is written to disk as it is recorded. The log has an identity, so the server can tell a client that it is following another session.
- Earlier reasoning is not sent when a resumed conversation offers other tools; the conversation goes on without it.
- ADR-0007's "one thing with two storage choices" is answered: the log stays in memory, and a file writer keeps a copy of every event as it is appended. ADR-0008's three questions are answered by decisions 3, 5 and 7. ADR-0026's decision 4 has its place.
- **Not covered:** replaying a past session without calling a model; comparing two runs side by side; deleting or archiving sessions from the page; sharing a session with another machine; the page's arrangement kept by the agent; a session shared by two runs at once.

- **Built and closed on 2026-11-15,** in five increments, resume cut in four by ADR-0028 and ADR-0029: every sitting that starts a conversation is saved as it happens and opened again from its tab in the page, where `--continue` was first planned (ADR-0028); any model a provider lists can answer; reasoning written under other tools is left out, which the live check confirmed on Anthropic; and every call records its main argument, so the Rules panel tries other rules against every saved call. Left open: reasoning sent back after a restart was not tried live, since the model did not reason in either try; Try's rows do not link to their calls.

## Revisit when

- Session files grow too large in use: request bodies stored once.
- The fork and replay direction is taken up: a session as the record a replay reads.
- Named scopes arrive (Milestone 9): whether a scope keeps its own sessions. _Not in Milestone 9 ([ADR-0030](0030-the-system-prompt-is-a-chosen-prompt-file-and-an-agent-names-one.md), decision 15)._
