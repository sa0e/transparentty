# ADR-0057: An agent can be named, and closed for good

**Status:** Accepted
**Date:** 2026-11-25
**Deciders:** Project owner

## Context

On 2026-11-24 the owner sent eight notes from using the window. Three of them asked for the Session panel's agents to have a right-click menu: "how to remove agent? — right click -> rename or close", and "remove subagent? — right click -> close". A fourth asked the same of a session's tab, "rename session tab — right click -> rename or close", which increments 9 and 10 build on this one.

What the code held:

- **An agent was named only by what started it:** its profile, else its first prompt's opening line ([ADR-0030](0030-the-system-prompt-is-a-chosen-prompt-file-and-an-agent-names-one.md)), and by its number, the id of its `conversation_started` event.
- **An agent, once started, stayed** in the Session panel, the Monitor and Usage for as long as its session's log held it. A split of one stood under it ([ADR-0021](0021-a-prompt-names-its-conversation-and-a-fork-starts-one.md)), and a subagent under its boss ([ADR-0039](0039-a-boss-starts-a-subagent-with-a-tool-call-and-reads-its-last-reply.md)).
- **History is append-only:** nothing that happened may be taken out of the log.

## Decision

Decided by the owner, in the plan of 2026-11-24:

1. **Closing an agent hides it for good,** against my recommendation of hiding it with a way to reopen it. It takes no more prompts, and nothing on the page brings it back. What it did stays in the log, for Calls, Events and the Inspector.
2. **Closing a boss closes its subagents with it,** and a turn any of them is answering is stopped.
3. **A subagent can be closed, not renamed.** Its boss names it by its number, so a name of the user's would tell the two apart.

Mine, in the plan:

4. **Each is an event under the conversation:** `agent_renamed {name?}`, with no `name` when the name is taken away; and `agent_closed {by?}`, where `by` is the boss's `agent_closed` for a subagent closed with it. The commands are `rename_agent {conversation, name}` and `close_agent {conversation}`. Neither falls back to the first agent, as `set_effort` does: each names the one it acts on.
5. **A name is cleaned up as one rule, `nameOf` in core:** each run of white space made one space, the ends trimmed, at most 80 characters, and no control character, since a name is shown in the terminal too. The empty name takes the name away. Session names (increments 9 and 10) take the same rule.
6. **A name is never sent to the model.** A rename is taken while the agent answers, since nothing it sends changes. A split does not take its origin's name: it is another agent.
7. **What a closed agent refuses, as `closed`:** a prompt, a split, a rename and a second close. A boss's `message_subagent` to a closed subagent ends as `closed`, and so does a `delegate` or message call waiting on one the user closed. The boss reads "The user closed subagent 41 for good". The list of the boss's own subagents leaves closed ones out. Effort, cache and context edits stay allowed: they change nothing ever sent.
8. **A stop for a close is recorded as `cancel_requested {source: "closed"}`,** after every `agent_closed` event, and each request before any switch is thrown, as a stop always was.
9. **The first agent is the first open one:** `firstConversation` passes over closed agents. A command or prompt that names none goes there, and every panel that falls back to the first does too. An agent chosen and then closed gives way to it.
10. **On the page,** the Session panel and the Monitor leave closed agents out. A split of a closed agent stands at the top, named by its origin's number. A closed subagent shows "Closed" on its boss's `delegate` card, in Open's place. Usage keeps a closed agent, since what it cost is in the session's sum, greyed and marked "closed" after its number, and it cannot be chosen there. Calls, Events and the Inspector are unchanged, since they show what happened.

    _Note, 2026-11-25 ([ADR-0059](0059-finished-subagents-leave-the-lists-a-session-is-titled-by-its-first-turn-and-prompts-show-their-type.md)):_ the two panels now also leave out a subagent that is done, unless it is the agent shown. The close confirm counts every open subagent, listed or not.
11. **The Session panel's right-click menu** offers Rename… and Close agent for an agent, and Close agent alone for a subagent. Rename… edits the name in the row's place: Enter or leaving the box keeps it, Escape gives it up, and the empty name takes it away. Close agent asks once, in the row's place, since nothing brings it back. It says how many subagents close with it, and the focus starts on Keep it.
12. **The page names an agent by the user's name first,** then its profile, then its first prompt. In the view models the user's name is the row's `title`, since a call's row already has a `name`, its tool's.

Session names, built in increments 9 and 10, every answer of the owner's the recommended one:

13. **Any saved session can be renamed:** the page offers Rename… on every tab of the strip, the open one too, and the harness takes a closed session as well. A new session that has not begun has no file yet, so there is nothing to rename.
14. **A session's name is kept in a file beside its own, `<session>.name`,** as its lock is: one line, the user's alone (mode 600). It is written whole to `<session>.name.new` first, then put in place. It moves into `archived/` and back with its session, and is deleted with it. The listing reads only `.jsonl` files, so neither file is taken for a session. A name read back goes through `nameOf` as a sent one does. A pipe, a file over 1 KB or a broken name reads as none, and the next rename writes over it.
15. **The rename is an event in the open session's log,** `session_renamed {session, name?, file}`, whichever session it names, since the log of a closed session is not open to add to. The command is `rename_session {session, name}`. A session another run has open is refused as `in_use`, and a name file that cannot be written as `unwritable_name`, its detail saying why.
16. **A session opened again carries its name on `session_started`,** and the listing carries it as `name` beside `session`, its file's name.

    _Note, 2026-11-25 ([ADR-0059](0059-finished-subagents-leave-the-lists-a-session-is-titled-by-its-first-turn-and-prompts-show-their-type.md)):_ a session's first turn may give it a title, `session_titled {title}` in its log. The title names its tab in place of the first prompt. It is not a name: a name the user gives still comes first, and no file is written for the title.

## Options considered

What closing does:

| Option                            | For                                               | Against                                                          |
| --------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------- |
| **Hidden for good (chosen)**      | The list stays short; one meaning, no second list | A slip has no way back on the page, so it asks first             |
| Hidden, with Reopen (recommended) | A slip costs nothing                              | A list of closed agents to keep, and a reopen event              |
| Taken out of the log              | Nothing is left                                   | Breaks append-only history; the log would no longer say what ran |

Where an agent's name is kept:

| Option                           | For                                                    | Against                                        |
| -------------------------------- | ------------------------------------------------------ | ---------------------------------------------- |
| **An event in the log (chosen)** | Seen in Events and the terminal; replayed with the log | A new kind of event                            |
| The window's own storage         | No harness change                                      | Lost in another window, unseen by the terminal |

Where a session's name is kept:

| Option                            | For                                                        | Against                                                                     |
| --------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------- |
| **A file beside it (chosen)**     | Any session, closed or held by another run; read in a look | A second file a session, to move and delete with it                         |
| An event in the session's own log | One file, as an agent's name is                            | A closed session's log is not open, and one another run has open is its own |
| The window's own storage          | No harness change                                          | Lost in another window, unseen by the terminal                              |

## Trade-off analysis

Closing for good keeps one meaning for "closed" and nothing more to list, at the cost of a slip. The confirm in the row is the price of that. Keeping both acts as events keeps the log the whole record: a session opened again shows the same names and the same closed agents, and the terminal says each as it happens.

## Consequences

- A session's log now says which agents the user closed and what each was called. A page that predates this shows every agent with its old name, as before.
- A `no_change` refusal of a rename reads "The item is already in that state", as for effort and cache. The page sends no rename that changes nothing.

## Not covered

- Reopening a closed agent.
- Trying rules on past sessions lists them by their first prompt, not by the user's name.
- Renaming a session from the page's Closed list, or from the Session panel's This session menu: only a tab's menu offers it.
