# ADR-0011: The panel workspace uses dockview, and its layout stays in the browser

**Status:** Accepted
**Date:** 2026-11-11
**Deciders:** Project owner

## Context

[ADR-0007](0007-graphical-interface-in-web-technology.md) decided on a graphical interface made of panels the user arranges. [ADR-0010](0010-gui-in-react-served-by-the-agent.md) built the first page with one fixed panel and left the docking library to the increment that builds the workspace. This is that increment. It also builds the second and third panels, because a workspace with one panel has nothing to arrange.

Three questions were due: what does the docking, what the new panels show, and whether the arrangement is remembered. The third one met a fact about browsers: stored data belongs to an address, port included, and [ADR-0009](0009-local-protocol-and-its-security-boundary.md) had the operating system choose a new port for every run.

## Decision

Chosen by the owner:

1. **Docking is done by `dockview`** (`dockview-react` 8.9.0, pinned exactly). It gives tabs, splitters, and dragging a panel to another side or onto another panel.
2. **The inspector panel shows HTTP exchanges**: a row per request to a provider, and the chosen one in full, the request as sent and the response as it arrived.
3. **A third panel, Events, shows the log itself**: every event of every kind, and the chosen one as JSON.
4. **The arrangement is kept in the browser** (`localStorage`), and **the port can be fixed in configuration** (`TRANSPARENTTY_SERVER_PORT`, 1024 to 65535), so that the address, and with it the saved arrangement and a bookmark, survive a restart of the agent.
5. **All of it arrives in one increment.**

Proposed alongside, shown to the owner in the brief and not objected to:

6. **The bar stays in the shell** and can open and close each panel and reset the arrangement. The prompt box moves into the conversation panel.
7. **The shell owns the connection and the event store. Each panel is a view model plus a thin component**, as in ADR-0010: `exchanges.ts` is a fold over the five `wire_*` events, grouped by their parent.
8. **Bodies are shown by the terminal's rule** ([ADR-0006](0006-wire-observer-streaming.md)): an event stream as it arrived, JSON re-indented, anything else untouched.
9. **Rows off screen are skipped by the browser** (`content-visibility: auto`). The rows still exist; nothing is windowed yet.
10. **A list follows its newest entry until the reader scrolls away from the end.**
11. **Floating groups are switched off**, and the page never asks the library for a pop-out window.

Not in the brief; they are how the above was carried out, or were found while trying it:

12. **Panels get the session through a React context**, not through the docking library, which would write whatever it is handed into the saved arrangement.
13. **The library is styled through its own variables**, each pointed at one of the page's semantic colour names. The page's files hold no colour of the library's; the library's stylesheet ships its own themes, which are not used.
14. **The arrangement is not an event.** It changes how the log is looked at, not what the agent did.
15. **A saved arrangement that cannot be used is dropped without a word**, and the default is shown. _One that names the panels which moved to the rail on 2026-11-17 is kept, with them taken out ([ADR-0035](0035-the-page-is-read-in-levels-and-shared-panels-sit-on-a-rail-outside-the-session.md), decision 3)._
16. **The bar has a button per panel** that shows whether it is open. The brief drew a menu.
17. **The inspector's detail does not follow the newest text**, so that the request stays in view. The conversation and the Events list do.
18. **A body's size is given in characters**, which is what the log holds, not bytes on the network.
19. **The page takes a token that arrives in the address while it is open.** A browser does not load a page again when only the part after `#` changes, so pasting the printed address into a tab that already showed the page did nothing. With a fixed port that is the usual case.
20. **A port that is taken stops the program** with a message that names the variable.

## Options considered

Docking. Each library was built into a page served with the agent's own content policy and tried in Chromium:

| Option                   | For                                                                                       | Against                                                                   |
| ------------------------ | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| **`dockview`**           | Full docking; layout to and from JSON; no dependency outside its own; released 3 days ago | Heaviest: about 430 kB of script and 139 kB of styles                     |
| `flexlayout-react`       | Full docking; about 200 kB of script; no dependency                                       | Version 0.11, so its interface may still change                           |
| `react-resizable-panels` | About 50 kB; no dependency                                                                | Splitters only as tried; its newer tab and workspace parts were not tried |
| Hand-written             | No dependency; in the spirit of the project                                               | Open, close and resize only; panels cannot be dragged to new places       |

What the inspector side shows:

| Option                   | For                                                              | Against                                            |
| ------------------------ | ---------------------------------------------------------------- | -------------------------------------------------- |
| Exchanges only           | The panel the roadmap names; edit and resend is planned on it    | Server start and refused requests show in no panel |
| **Exchanges and events** | Everything in the log can be seen; the raw list is the reference | About 120 more lines                               |
| Events only              | The simplest view model                                          | One exchange has to be read across many rows       |

Where the arrangement is kept:

| Option                         | For                                 | Against                                                                |
| ------------------------------ | ----------------------------------- | ---------------------------------------------------------------------- |
| **Browser, with a fixed port** | Survives restarts; a bookmark works | A port that never changes (see the consequences)                       |
| Browser only                   | Nothing new in configuration        | Lost at every restart of the agent, because the port is a new address  |
| Not kept                       | Least code                          | The page forgets every time                                            |
| Kept by the agent              | Survives everything, on any browser | A command, an event and a file; persistence is Milestone 8's to design |

## Trade-off analysis

The project writes its protocols by hand because they are what it sets out to understand. Docking is not: it is a large amount of pointer and layout code with nothing in it about agents. A library was therefore acceptable, and among the two that do full docking the one with the longer record and a stable version number was chosen over the lighter one.

The fixed port gives up something ADR-0009 had without stating it: a port nobody could know in advance. None of the three checks depends on that, so the boundary holds. What changes is in the consequences below.

## Consequences

- The page has panels that open, close, resize, stack as tabs and move. Three exist: Conversation, Inspector, Events.
- **The page is three times heavier**: 0.66 MB of script (was 222 kB) and 145 kB of styles (was 3 kB). It is served from loopback, so the cost is in parsing, not in transfer.
- The GUI has three run-time dependencies: `react`, `react-dom` and `dockview-react`, which brings `dockview` and `dockview-core` by the same author.
- **Tried in Chromium, against the offline stand-in:** no violation of the content policy; resizing with the splitter; closing a panel from its tab and from the bar; opening it again with its content intact; resetting; the arrangement surviving two restarts of the agent on a fixed port; the Events list holding its place during a reply once scrolled up; light and dark; a taken port and an out-of-range port stopping the program with a message.
- **Not tried: dragging a tab to another place.** The automated drag did not move one, which is common for browser drag-and-drop and says nothing either way. It needs a hand on a mouse. Also not tried: any other browser.
- **Whoever listens on the fixed port owns that address in the browser.** If another program takes the port while the agent is not running, a bookmark opens that program's page, which can read the saved arrangement and ask for the token. The agent itself then refuses to start, and says so. Anything that runs as the same user could already read `.env`; on a machine with several users this is new.
- **A page left open across a restart is more likely to show wrong data** when both the port and the token are fixed (the debt recorded in ADR-0010): it reconnects and asks only for events after the last id it holds.
- A panel behind another tab is not in the page. It keeps folding the log, and it loses its scroll position unless it was following the end. _2026-11-25, at the owner's note "Page redraws and rescrolls when switching tabs": the library's renderer is `always`, so a panel behind another tab stays in the page, hidden, and keeps its place; it still takes in nothing while hidden (ADR-0051), since whether it is shown does not depend on the renderer. 2026-11-26: that did not end the rescrolling on a switch of session, whose cause was the replay of the log drawn piece by piece; the page now takes a session's history in one piece (a note on ADR-0009)._
- A panel that is opened late folds the whole log once. The Events panel makes a row for every event; the browser skips painting those off screen but React still creates them.
- A panel opened from the bar goes beside its usual neighbour, or where the library puts it when that neighbour is closed.
- The saved arrangement is in the library's own format. A new version of the library, or of the panels, may not be able to read an old one; it is then dropped (item 15). The storage key carries a number for a deliberate break.
- The styling relies on one class name of the library, `dockview-theme-light`, as the place where its variables are set.
- Without `--serve` nothing changes: ten offline captures of the terminal program are identical before and after.

## Revisit when

- A list stutters: render only the rows on screen.
- The context and history panels are built (the next increment): they are two more entries in `PANELS`.
- Themes are built: give the library a theme of the page's own, in place of overriding its light one.
- Sessions are persisted (Milestone 8): the log gets an identity, and the arrangement may move to the agent. _Planned in [ADR-0027](0027-a-session-is-the-event-log-on-disk-resumed-by-appending.md) on 2026-11-15: the log gets an identity; the arrangement stays in the browser._
- The GUI is packaged: the window chooses the port and the token itself, and the fixed port may no longer be needed.
- Keyboard use of the workspace matters: check what the library offers for moving panels without a mouse.
