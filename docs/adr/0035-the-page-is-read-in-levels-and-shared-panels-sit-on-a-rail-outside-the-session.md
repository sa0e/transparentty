# ADR-0035: The page is read in levels, and the shared panels sit on a rail outside the session

**Status:** Accepted; decision 2 changed on 2026-11-21 (the sheet lies over the session's frame), and decision 5 amended by [ADR-0049](0049-settings-are-a-file-of-ours-set-from-the-page-with-the-environment-over-them.md) (a gear at the rail's foot opens Settings, the rail's first icon)
**Date:** 2026-11-17
**Deciders:** Project owner

## Context

On 2026-11-17 the owner opened a redesign: "I feel like we're mixing areas here." They had pointed at the Agent Radar canvas extension for GitHub Copilot and its feed of every command each agent called. In their view the session is the top level, each with a view of what its agents are doing and a history of their tool calls, while "Rules, Profiles, Prompts, Tools...these feel like they don't belong at the same level as the 'conversation' but should somehow be promoted to a level where all sessions share them". They were not sure how to show that.

What the page held:

- **One docking area for everything** below the session tabs ([ADR-0011](0011-panel-workspace-with-dockview.md), [ADR-0028](0028-sessions-are-opened-from-the-page-and-the-app-opens-with-none.md)): the Session panel; the panels that follow the agent chosen in it (Agent, History, Context, Inspector); Events; and Tools, Rules, Prompts and Profiles, all as tabs behind the Inspector. Nothing said which panel follows what.
- **The page starts over when the session changes:** `App` gives its `Session` a new `key`, so the store, the dock and every panel are rebuilt from the new session's log. The dock's arrangement outlives that because it is kept in the window's storage, not in React.
- **The four "shared" panels are shared by a folder, not by every session.** Since [ADR-0034](0034-each-session-has-its-own-folder-and-its-agents-start-from-the-session-panel.md) each session has its own folder: the rules come from that folder's rules file, the tools work in it, and Prompts and Profiles list the project's (that folder's) and yours. Tools and Rules read the session's log, which records the folder's tools and rules when it opens; Prompts and Profiles ask the harness for its lists.
- **Two counts in them belong to the session in front:** a tool's use, and the calls a rule decided.

The step was briefed with a mockup of the window: a rail at the left edge, a sheet beside it, and the session's tabs and panels in one frame.

## Decision

The owner's, from the redesign's discussion:

1. **The page is read in three levels:** what the sessions of a folder share (Profiles, Prompts, Rules, Tools); the session (the Session panel with each agent's status line, Calls, Events); and the agent chosen in the Session panel (Agent, History, Context, Inspector). The Calls panel and the status lines were the first two steps of this redesign.
2. **The shared panels are opened from a rail outside the session's frame,** one at a time in a sheet beside it, which pushes the frame aside rather than covering it, so a rule or a prompt can be edited while an agent is watched (the owner's choice of the recommended option).

   _Changed by the owner on 2026-11-21: "All the left panels should appear over-top any other panels instead of shifting all other panels to the right." The sheet now lies over the frame's left part, with a shadow, and the frame keeps its width; the part of the frame it does not cover can still be used. It closes as before: its ×, its button on the rail, or Escape._
3. **A saved arrangement keeps what it held, minus the four panels** (the owner's choice, against my recommendation of starting once from the default arrangement). `withoutPanels` in `layout.ts` takes them out each time an arrangement is restored, with a group or a branch left empty.
4. **The counts stay, labelled "in this session"** (the owner's choice of the recommended option), until the Calls panel's filters can take their place.

Mine, shown in the brief:

5. **The rail lists the four by name, without icons,** in a column at the window's left edge; a button stays pressed while its sheet is open. Icons wait for the pass over the look.
6. **The sheet is the panel as it was,** under a heading that names the panel and the folder whose it is ("Rules · alpha"), the folder of the session in front, its full path on hover. Its × closes it, as does its button on the rail, and Escape anywhere in it but a field, so that Escape in an editor keeps the editor. Its edge is dragged, or moved with the arrow keys, to set its width, between 260 and 760 pixels, saved when the drag ends.
7. **Which sheet is open and its width belong to the window,** like the arrangement: kept in the window's storage under their own key, so a change of session or a restart keeps them. They are not events, for the reason the arrangement is not one: they change how the log is looked at, not what the agent did.
8. **The session's frame is a border** around its tab strip and its docking area. The Panels menu lists only the panels in the frame.
9. **Nothing changes on the wire or in the harness.** The four panels read what they read before, from the session in front.

## Options considered

### Option A: a rail with a sheet that pushes the session aside (chosen)

| Dimension   | Assessment                                                                                                 |
| ----------- | ---------------------------------------------------------------------------------------------------------- |
| Complexity  | Low: one component and a small module of state; the four panels unchanged                                  |
| Levels      | Shown by where things are: outside the frame is shared, inside it is the session's                         |
| Room        | The sheet takes width from the frame while it is open                                                      |
| Familiarity | Visual Studio's tool windows docked at the side, and the document well beside them; VS Code's activity bar |

### Option B: a second docking area for the shared panels

| Dimension  | Assessment                                                                                   |
| ---------- | -------------------------------------------------------------------------------------------- |
| Complexity | High: two docking libraries side by side, two saved arrangements, drags between them blocked |
| Levels     | Shown, but two areas that look alike invite moving panels between them                       |

### Option C: a pinned "Project" tab at the start of the session strip

| Dimension  | Assessment                                                        |
| ---------- | ----------------------------------------------------------------- |
| Complexity | Low: one more tab with its own arrangement                        |
| Levels     | Wrong: it puts what is shared beside the sessions, as one of them |

### Option D: a separate settings window

| Dimension | Assessment                                                             |
| --------- | ---------------------------------------------------------------------- |
| Room      | None taken from the session                                            |
| Use       | A rule or a prompt can no longer be read beside the agent that uses it |

## Trade-off analysis

The rail costs width while a sheet is open, and gives up dragging a shared panel next to a particular session panel, which the dock allowed. In exchange the levels can be seen without being explained, and a change of session no longer rebuilds where those panels stand. Keeping the owner's arrangement costs a small function that edits the docking library's saved form, which that library could change; a form it cannot read falls back to the default arrangement, as before.

## Consequences

- **Easier:** telling what follows the session from what follows the folder; editing a prompt or a rule beside a running agent; adding another shared panel, which is one entry in `SHARED`.
- **Harder:** a narrow window: with a sheet open, the session's frame keeps what is left.
- **Revisit:** the counts in Tools and Rules, which belong to the session in front, once Calls has filters.
- **Not done:** what the rail shows is the folder of the session in front; sessions are not grouped by folder. If a level per folder proves useful, the strip could group its tabs by folder and the rail follow the group.

## Revisit when

- The pass over the look gives the rail icons.
- The Calls panel gains filters by tool and by rule.
- Sessions of more than one folder are worked on side by side often enough that a level per folder would help.
