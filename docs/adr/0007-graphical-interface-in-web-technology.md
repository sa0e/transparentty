# ADR-0007: A graphical interface in web technology, beside a plain terminal UI

**Status:** Accepted, amended by [ADR-0008](0008-agent-event-envelope-and-event-log.md) (events carry facts, not a summary) and [ADR-0009](0009-local-protocol-and-its-security-boundary.md) (the transport, and what the server checks)
**Date:** 2026-11-11
**Deciders:** Project owner

## Context

The project was planned as a terminal program with a polished full-screen terminal UI arriving late ([architecture](../architecture.md#user-interface)). After Milestone 2 the owner asked when presentation should start to guide design, and a mockup pass followed. Three terminal layouts were drawn; the owner then said what they actually want: a desktop application in the manner of current coding-agent apps, with separate panels (conversation, context, inspector, tools, history) that the user opens, closes, resizes and arranges freely.

Two facts made this the moment to decide. Milestone 3 introduces the event stream every UI consumes and the way prompts and cancellation reach the agent, and both look different when the main UI is a separate graphical program. And one presentation problem had already been worked around rather than solved: under `--wire` the raw stream and the rendered reply compete for one terminal, so the reply is held back until the stream ends.

## Decision

Chosen by the owner:

1. **Two interfaces over one event stream, deliberately unequal.** A rich graphical interface is the main one. The terminal keeps a plain interface: one stream of lines, each harness action a line. A full-screen terminal UI is not built.
2. **The graphical interface is built in web technology** (HTML, CSS, TypeScript), not in a native toolkit.
3. **The first graphical work comes before Milestone 3**, as its own milestone (G1 in the roadmap).

Proposed alongside, stated to the owner and not objected to; each is confirmed or changed when its increment is briefed:

4. **The GUI is a separate process** that talks to the agent over a local protocol: events out, commands in (send a prompt, cancel, answer a permission prompt).
5. **The end product is a desktop window, not a browser tab.** It is developed in a Chromium-based browser first and wrapped later. Electron is the expected wrapper on Linux; packaging gets its own ADR. _Decided in [ADR-0033](0033-the-desktop-window-is-electron-around-the-agent-and-the-agent-shows-files.md) on 2026-11-16: Electron, a shell that starts the agent as it is and opens a window on its address; Linux first._
6. **Every panel is a view over the same event log.** The log is append-only and held in memory, so a panel opened late can show what already happened.
7. **The GUI may take dependencies**: a component framework, a docking layout, renderers for markdown, code and diffs. Each needs a stated reason, in an ADR at the point it is added. `src/core/`, the providers and the terminal UI keep the existing rule and stay as they are. _The first renderer, `marked` for Markdown, is recorded in [ADR-0045](0045-a-reply-is-drawn-as-markdown-by-elements-of-ours-and-never-becomes-markup.md) on 2026-11-20._
8. **The local server binds to loopback only and requires a token.** It can cause shell commands to run, so it is treated as a security boundary from its first increment. _Replaced by ADR-0009: loopback and a token are not enough; the server also starts only when asked and checks the Host and Origin of every request._

What this asks of the core, whichever panel is drawn first:

- **One ordered stream.** Wire exchanges, retries and reply events arrive through one channel. Today the wire observer and the stream events are separate.
- **Identity and two levels of detail.** Every event has an id, a kind, a one-line summary and a detail that is shown on demand. _Withdrawn in part by ADR-0008: an event carries facts, and each interface writes its own summary line from them._
- **Links between events.** A tool call points at the request that asked for it; a retry points at the response that failed.
- **Timing** on every event.
- **Serializable events.** They cross a process boundary, so nothing may depend on object identity or carry a raw error object. Today the wire observer does both.

## Options considered

What kind of interface:

| Option                          | For                                                                     | Against                                                                                  |
| ------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Full-screen terminal UI only    | One program, works over SSH, matches the original plan                  | Panes, focus, scrolling and raw input are hand-written; cannot give free-floating panels |
| Rich GUI and rich terminal UI   | Best of both                                                            | Every later feature is designed and built twice                                          |
| **Rich GUI, plain terminal UI** | Panels where they are easy; the terminal still pipes, scripts and tests | Two consumers to keep working; no rich experience over SSH                               |
| GUI only                        | Least to maintain                                                       | Nothing to pipe or script, and no second consumer to keep the event design honest        |

What the GUI is built in:

| Option                | For                                                                                                      | Against                                                                                              |
| --------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Web technology**    | Event types shared with the agent in one language; strongest ready-made markdown, code, diff and docking | A bundled browser engine costs memory and startup time; long lists must render only what is visible  |
| Avalonia (C#, XAML)   | Native rendering, lower memory, and a stack the owner already reads fluently                             | A second language and toolchain; event types defined twice; weaker markdown, code and diff rendering |
| Other native toolkits | Native                                                                                                   | A second language with none of Avalonia's familiarity for the owner                                  |

How it is hosted:

| Option                            | For                                                   | Against                                                                       |
| --------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------- |
| Browser tab only                  | No packaging at all                                   | Not the dedicated application the owner wants                                 |
| Tauri (system web view)           | Small and light                                       | On Linux the system engine is WebKitGTK, noticeably less smooth than Chromium |
| **Browser first, Electron later** | Same engine in development and in the product; smooth | Roughly 150 to 300 MB of memory and a large dependency once wrapped           |

## Trade-off analysis

The owner's instinct was that web applications are slow and second-rate. The parts of that reputation that apply here are memory, startup time and long lists; network latency does not, because the agent runs on the same machine. Against that, the two things this GUI most needs are a docking panel layout and good rendering of markdown, code and diffs, and both are far more mature in web technology than anywhere else. Sharing the event and command types between agent and GUI, checked by one compiler, weighed heavily: the events are the contract everything else hangs on.

Avalonia is the option most likely to be regretted for not choosing, since the project's goal is understanding and the owner knows that stack. Because the GUI is a separate process, this choice stays reversible: a second GUI in another technology would speak the same protocol.

Building the GUI before Milestone 3 delays history, retry and tools by one milestone. In exchange, Milestone 3's prompts and cancellation are built once, as commands from the GUI, instead of once for a terminal REPL and again later.

## Consequences

- The project is no longer terminal-only. Its name, which means "transparency, in a TTY", is the owner's call and is not decided here.
- The wire observer's pairing by object identity ([ADR-0005](0005-wire-observer.md)) has to become pairing by id, and failures have to be reported as serializable descriptions.
- An in-memory event log arrives now, ahead of the persistent session log planned for Milestone 8. The two should end up as one thing with two storage choices. _Planned in [ADR-0027](0027-a-session-is-the-event-log-on-disk-resumed-by-appending.md) on 2026-11-15: the log stays in memory, and a file writer keeps every event on disk as it is appended._
- Every later feature that adds an event costs a line in the terminal UI and a rendering in the GUI.
- The `--wire` hold-back in `main.ts` stays for the terminal; in the GUI the wire and the reply are simply two panels.
- The convention "presentation lives only in `src/ui/`" needs rewording once the GUI has a directory of its own. `CLAUDE.md` is updated then, not now.
- The mockups from 2026-11-11 exist only in the conversation in which they were drawn. The panel set above is what they established.

## Revisit when

- The first panel is built: choose the framework and the docking layout, in an ADR. _The framework is chosen in ADR-0010: React. The docking layout is still open._
- The local protocol is built: choose its transport (server-sent events with POST, or a WebSocket). _Done in ADR-0009: server-sent events with POST._
- The GUI is usable day to day: decide packaging, and with it true separate operating-system windows.
- The owner starts working mostly over SSH: reconsider a fuller terminal UI.
- Themes are designed: decide the theme format and how far user customization goes.
