# ADR-0034: Each session has its own folder, and its agents start from the Session panel

**Status:** Accepted
**Date:** 2026-11-16
**Deciders:** Project owner

## Context

After their first try of the desktop window (G2, increment 5), the owner described the workflow they want, on 2026-11-16: "I could start a new session and a new session tab is created. The Conversations panel i'm thinking of as a 'Management' tab with a list of conversations and other options for managing that particular session. My working folder is also picked within this tab and applies across this session tab ONLY. If I select a different session in the session toolbar, that management panel shows that sessions working folder. From here, I could start a new conversation. The conversation panel would show something like 'start a convo to begin' or something but otherwise blank, you cannot just go straight to the conversation panel to start talking."

Asked how the program should follow a session's folder, they answered that the word "agent" had confused them: "I'm imagining each Conversation == Agent. There should be conversations that can be children of other conversations", an agent allowed to delegate a task to subagents whose work shows as children of the first, each in a window of its own. "'conversation' may be too limiting a word."

What the code and the documents held:

- **The word "agent" meant three things:** the background program the window starts (these documents' "the agent"); the definitions you keep ([ADR-0030](0030-the-system-prompt-is-a-chosen-prompt-file-and-an-agent-names-one.md)'s agents, a prompt, a model and a memory); and, to the owner, each conversation.
- **One folder per running program,** fixed when it starts (`openFolder(process.cwd())` in `main.ts`): the file tools reach only it; the rules file, `AGENTS.md`, the project's prompts and agents, the agents' memories, where sessions are kept, listed and locked, and the rule tries over saved sessions all follow it.
- **One session open at a time** ([ADR-0028](0028-sessions-are-opened-from-the-page-and-the-app-opens-with-none.md), decision 4); the strip lists the sessions of that one folder (decision 3); a prompt that names no conversation starts one (decision 6).
- **The window's folder is one per window** ([ADR-0033](0033-the-desktop-window-is-electron-around-the-agent-and-the-agent-shows-files.md)): chosen on the first start, remembered, and since G2's increment 5 changed by a button in the bar that starts the program again elsewhere.
- **The conversations of a session are already a tree:** a split hangs under the conversation it was split from (C2).

The brief drew the window with a Session panel holding the folder, the agents and starting one, and an empty agent panel; the owner said "The picture above is right."

## Decision

Decided by the owner:

1. **The words.** An **agent** is what was called a conversation: one line of work with a model, which answers the user or works on a task for its parent; an agent started by another is a **subagent**. A **profile** is what ADR-0030 called an agent you keep: a saved prompt, model and memory an agent can start from. **The harness** is the background program the window starts, which calls the models and runs the tools; these documents called it "the agent". New text uses these words. Earlier ADRs keep theirs, read through this note. _Built in increment 4 (2026-11-16): every word the window shows, the harness's refusals and errors included; the terminal keeps its words._ _Since 2026-11-17 a profile's model is a preferred one, changed at start (ADR-0030, decision 6)._
2. **A session has its own folder,** chosen in its Session panel while the session is new, with the system's folder dialog, and fixed once its first agent starts. To work elsewhere, the user starts a new session. Each session tab shows its folder, and choosing another tab means its folder.
3. **The Conversations panel becomes the Session panel:** the session's folder, its agents as a tree, starting a new agent, and the session's own actions. _Built in increment 3 (2026-11-16): titled Session now, at the owner's choice, its contents saying "conversation" until increment 4; the folder with Change… while the session is new, through the window's `chooseFolder`, fixed after; the session's actions once it has begun; each tab naming its folder._
4. **Agents start only from the Session panel.** Until one exists the agent panel, the former Conversation panel, says to start one there and has no prompt box. _Built in increment 2 (2026-11-16), in today's words until increment 4: the harness refuses a window's prompt that names no conversation (`no_conversation_named`), the prompt box is drawn only for a conversation that exists, and the empty panel points to the Conversations panel with a button that shows it._ _A chat is the exception since 2026-11-22: its first prompt starts its agent, from the Agent panel ([ADR-0053](0053-a-chat-is-a-session-with-no-folder-no-tools-and-its-own-prompt.md), decision 17)._
5. **The browser is unsupported.** The desktop window is the one place a feature must work; this reverses ADR-0033's decision 9. My reading, stated to the owner: the page may still load in a browser for tries where it happens to work, and nothing is built for it.
6. **Sessions with their folders come first; subagents are a milestone of their own after them,** built on the same tree of agents.

Mine:

7. **One harness, in the folder of the one open session.** A session stays the only one open (ADR-0028, decision 4). Opening a session, or choosing a new session's folder, moves the harness into that folder: the file tools, the rules file, `AGENTS.md`, the project's prompts and profiles and the memories are read there again and recorded as at its start (`tools_available` with its folder, `rules_available`). A harness per tab, several sessions answering at once, was the alternative, at the price of a process per tab.
8. **A new session's folder is the one the session before it used,** until it is changed; on the first run ever, the folder the harness was started in. Choosing one is a command the page sends with the path the dialog gave, recorded as an event, refused once the session has begun or when the path is not a folder the harness can read. The dialog is the window's, reached through its bridge.
9. **The strip lists the sessions of every folder,** oldest first as G2's increment 5 left it, each tab naming its folder. Session files stay where they are, under their folder's place in the sessions folder. _Built in the harness in increment 1 (2026-11-16), with decisions 7 and 8: a workspace (the folder's file tools and rules) made at each opening and recorded; `choose_folder` and `session_folder_set`; every folder's sessions listed, each with its folder; a session whose folder cannot be opened opens to be read, `session_folder_gone`, the owner's choice, and refuses new work as `folder_gone`._
10. **The words change on the page and in new text first.** The log's event kinds and the commands keep their names (`conversation_started`, `start`, `fork`), since saved sessions hold them; renaming them would mean reading both, and waits until it pays. _One exception, the owner's choice in increment 4 against mine: the profiles' folders are renamed on disk, `agents/` to `profiles/` (the user's and each project's `.transparentty/`), the harness moving a folder still under the old name once, recorded as `profiles_moved`; `TRANSPARENTTY_AGENTS_DIR` is still read as the old name of `TRANSPARENTTY_PROFILES_DIR`._
11. **The window has no folder of its own any more:** the bar's folder button and the remembered folder go, and the harness starts in the user's home folder. _Changed in increment 3 by the owner's choice: the shell starts the harness in the home folder, and in the window a new window's first new session works in the folder of the session used last, when it opens._
12. **The terminal face keeps working as it does:** one folder, the one it is started in, and a one-shot prompt that starts a session and an agent there. ADR-0028's decision 6 holds for the terminal only.

## Options considered

How the harness follows a session's folder:

| Option                                                 | For                                                                                                 | Against                                                                               |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| **One harness, moving into the open session's folder** | One process; one session open at a time already; nothing new on the wire between window and harness | A session's tools and rules are set up again at each opening                          |
| A harness per session tab                              | Several sessions answer at once                                                                     | A process per tab, each with its own address, token and lock; the window juggles them |

Where the folder is chosen:

| Option                                | For                                            | Against                                                                   |
| ------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------- |
| **In the Session panel, per session** | The owner's workflow; a tab is a place to work | Every per-folder thing follows the open session                           |
| Per window, as G2 left it             | Built                                          | Two projects need two windows, or a restart                               |
| Per agent                             | The finest grain                               | One session's agents working in different folders, which nobody asked for |

After a session has begun:

| Option           | For                                                     | Against                                     |
| ---------------- | ------------------------------------------------------- | ------------------------------------------- |
| **Folder fixed** | What was read and run stays true of the folder it names | Working elsewhere takes a new session       |
| Changeable       | One session for everything                              | Earlier results name another folder's files |

## Trade-off analysis

Moving one harness from folder to folder keeps everything ADR-0028 and ADR-0033 built (one process, one open session, one address for the window) and turns what was set up once at start into what is set up at each opening, each step recorded as before. The price is that two sessions cannot answer at once; nothing asked for that yet, and subagents run inside one session. Fixing the folder once a session has begun keeps every tool result true of the folder it was read in. Keeping the log's old names avoids a migration of saved sessions while the words the user reads change at once.

## Consequences

- What the harness does at its start, for one folder, it does at every opening of a session, for that session's folder; the terminal face keeps the old way.
- The strip shows sessions of every folder; a tab says which.
- A prompt with no agent is refused from the window; agents start in the Session panel.
- The window's bar loses its folder button, and the window's settings their folder.
- **Not covered:** subagents (the next milestone); an agent working in a folder other than its session's; two sessions answering at once; renaming the log's event kinds.

## Revisit when

- Two sessions should answer at the same time.
- The log's old names confuse more than a migration costs.
- Subagents need a folder of their own.
