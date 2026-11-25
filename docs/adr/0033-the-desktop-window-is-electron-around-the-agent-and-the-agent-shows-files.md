# ADR-0033: The desktop window is Electron around the agent as it is, and the agent shows files itself

**Status:** Accepted
**Date:** 2026-11-16
**Deciders:** Project owner

## Context

On 2026-11-16 the owner asked to "start moving this to a real app and out of the browser", with a right-click menu, and on a session tab "open in explorer": open the session file's location in the system's own file manager. They asked for the design first.

What the documents and the code held when the discussion began:

- **[ADR-0007](0007-graphical-interface-in-web-technology.md), decision 5:** the end product is a desktop window, not a browser tab. It is developed in a Chromium-based browser first and wrapped later. Electron is the expected wrapper on Linux; packaging gets its own ADR. This is that ADR.
- **[ADR-0009](0009-local-protocol-and-its-security-boundary.md) and [ADR-0010](0010-gui-in-react-served-by-the-agent.md)** leave one question for this moment: how a packaged window receives the token without the user copying it.
- **How the page runs today:** the agent serves it under `--serve` on loopback. The token is in the address's fragment, and every request's Host and Origin are checked. The port is fixed by `TRANSPARENTTY_SERVER_PORT`, else the system chooses one. The page keeps its layout in `localStorage`, which a browser keys by origin, port included. The agent's project folder is the folder it was started in. SIGTERM ends it and gives its session's lock back.
- **Where the page has been tried:** only in Chromium, the built-in browser of the Claude desktop app.
- **The owner's machine:** CachyOS, KDE Plasma on Wayland, Bun 1.4.4, WebKitGTK 4.1 (2.54.2, no 6.0). Dolphin provides `org.freedesktop.FileManager1` on the session bus and is started on demand. `gdbus` and `xdg-open` are installed. Checked read-only on 2026-11-16.
- **The owner's rule:** nothing on the command line; every option has its place on the page, eventually.

A research pass on 2026-11-16 compared the shells as they stood that day. Its findings are in the first table below.

## Decision

Decided by the owner, all four as recommended:

1. **The shell is Electron.** It brings its own Chromium, the engine the page has always been tried in, and runs natively on Wayland. It lives in a folder of its own, `desktop/`, with its own `package.json`: `src/` keeps no run-time dependency, and `gui/` takes none of the shell's.
2. **The agent does what the system does, and the page draws its own menus.** Showing a file in the file manager is a command the page sends and the agent carries out, recorded as an event like every other action. The right-click menu is drawn by the page, styled through the semantic tokens, and works from the keyboard too. It is the same in a browser tab. The shell's native menus and its `shell.showItemInFolder` are not used for anything the log should see. _Built in increment 2 (2026-11-16): `ContextMenu`, a `popover="auto"` element with `role="menu"` placed by the page, on each session tab (Show in file manager, Close session) and each closed session (Show in file manager, Reopen, Delete…); the browser's own menu stays everywhere else; a note under the strip when the file was not selected or not shown._
3. **The shell starts the agent as it is, as a child process, and opens a window on its address.** The agent runs under Bun as today, with `--serve`. The window is one more client of the local protocol, so ADR-0009's checks of the token, the Host and the Origin stay as they are. The shell stops the agent when the window closes, by SIGTERM. _Since [ADR-0058](0058-transparentty-runs-on-windows-itself.md) (2026-11-25), by closing its stdin, which works on Windows too and when the window crashes; SIGKILL stays the fallback._
4. **Linux first, started from the app menu.** A desktop entry points at the repository, so the window starts without a command line. There is no package yet. The calls that show a file are written for Linux, macOS and Windows from the start; only Linux is tried.

Mine, following from those:

5. **The command names what to show, never a path.** At first that is only a session, by its id. The agent finds its file itself, open or closed, as `close_session` does. A session with no file yet, one not begun, has nothing to show, and the menu says so. Later targets, such as the project folder or a file a tool read, are new variants of the same command. _Note of 2026-11-22: the session's folder came first, at the owner's asking, and as a command of its own, not a variant. The Session panel's path is a link that opens the folder itself, its contents shown, not its parent with it selected, so it takes the shape of `open_link` (ADR-0045): `open_folder`, naming nothing, since the page does not know a new session's name; `folder_open_asked {session, folder}`, then under it `folder_opened` or `folder_not_opened {tries}`. On Linux `ShowFolders` of `org.freedesktop.FileManager1` through `gdbus`, else `xdg-open` of the folder; `open` on macOS; `explorer` on Windows. The panel's note "Fixed once the session started" went at the same time, at the owner's word._
6. **How the agent shows a file, by system:**
   - **Linux:** `ShowItems` of `org.freedesktop.FileManager1` on the session bus, called through `gdbus`, which opens the folder with the file selected. When no file manager answers, `xdg-open` of the folder, which opens it without a selection.
   - **macOS:** `open -R`.
   - **Windows:** `explorer /select,`.

   Each is a child process run through `node:child_process`, in an adapter behind a port that `main.ts` injects, so core stays pure. The event records the file, the way used, and a failure as a failure.

   _Built in increment 1 (2026-11-16): the command `show_in_file_manager {session}`; `file_show_asked` at once, then under it `file_shown {selected, tries}` or `file_not_shown {tries}`, each try the program, its arguments, its exit code and what it wrote to its error output; `src/system/file-manager.ts`, whose runner `main.ts` hands to `showFile` with the agent's keys withheld from its environment; a limit of 10 seconds a try. Explorer's exit code is not trusted._
7. **The shell hands the agent its token in the environment,** `TRANSPARENTTY_SERVER_TOKEN`, never on the command line, which every user of the machine can read. The window opens `http://127.0.0.1:<port>/#token=…`. This answers ADR-0009's and ADR-0010's question. The port stays the same from run to run, so the layout the page keeps by origin survives.
8. **The shell reads no key and no `.env`.** The agent loads its own settings, as it does today.
9. **The browser stays supported.** The same page, the same agent and the same commands work in a tab, and a tab and the window can be open on one agent at once. _Reversed by the owner on 2026-11-16 ([ADR-0034](0034-each-session-has-its-own-folder-and-its-agents-start-from-the-session-panel.md), decision 5): the browser is unsupported; the window is the one place features must work._

Not decided, each settled in its increment's brief:

- **Which folder the window's agent works in.** Today it is the folder the agent starts in, and an app menu has none. The choices: the repository; a folder chosen on the page and remembered; one window per project. This one is the owner's. _Decided by the owner in increment 3 (2026-11-16): chosen once with the system's folder dialog and remembered; "Open folder…" in the window's menu changes it and starts the agent again there._
- How the shell picks or learns the port, and what the window shows when the agent fails to start. _Increment 3: a port the system says is free, remembered while it stays free; the window shows how the agent ended and its last 200 lines._
- Whether the shell is TypeScript built to JavaScript, or JavaScript checked by `tsc`, and whether `desktop/` joins the root's workspaces, so one `bun install` fetches Electron. _Increment 3: TypeScript built by `bun build`, and `desktop/` joins the workspaces; Electron 45 fetches its binary on first use. The agent is started with `--env-file=<repository>/.env`, so the folder it works in lends it no `.env` of its own._
- How the desktop entry is installed the first time without a command line. _Decided by the owner in increment 4 (2026-11-16), against my recommendation of a menu item in the window: a one-time command, `bun run desktop:install`, which writes `io.github.sa0e.transparentty.desktop` and its icon to the user's data folder and names both; the window takes that ID with `app.setDesktopName`. The icon is copied before the entry is written: on the owner's install the entry came first, and the running Plasma shell kept showing it without an icon._

## Options considered

Which shell, as of 2026-11-16:

| Option                         | For                                                                                                                    | Against                                                                                                                                                                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Electron** (v45.3)           | Its own Chromium (156), the engine the page is tried in; native Wayland since v38; native menus and a reveal if wanted | About 125 MB for an empty app; a second JavaScript run-time beside Bun                                                                                                                                                        |
| Tauri 2 (2.12)                 | Small; the system's webview                                                                                            | On Linux that is WebKitGTK, an engine the page was never tried in; open Wayland bugs, one drawing context menus in the wrong place (#13608); a child process left running on exit until the 3.0 alpha (#14360); Rust to build |
| Electrobun (2.0)               | Its main process is Bun                                                                                                | Forces XWayland; no context menus on Linux; CachyOS support "community" only                                                                                                                                                  |
| Wails 3, Neutralino, Photino   | Small                                                                                                                  | Wails 3 needs WebKitGTK 6.0, not installed, and cannot select the file it shows; Neutralino and Photino have no custom menus and no way to show a file                                                                        |
| An installed browser app (PWA) | No dependency                                                                                                          | Cannot show a file; tied to one port                                                                                                                                                                                          |

Where the system's actions happen:

| Option                                    | For                                                                    | Against                                                                                       |
| ----------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **The agent, the page drawing its menus** | Every action an event; works in a browser too; one place for the calls | Menus are ours to draw and to make work from the keyboard; they look like the page            |
| The shell, with native menus and its API  | A native look; Electron already speaks to the desktop portal           | The action happens where the log cannot see it, unless the shell reports it; nothing in a tab |

How the window reaches the agent:

| Option                                   | For                                                                                         | Against                                                                                         |
| ---------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **The shell starts the agent as it is**  | Nothing in `src/` changes for it; ADR-0009's checks hold; the window is a client like a tab | Two processes; the shell must start, watch and stop the agent                                   |
| The agent inside Electron's main process | One process; no port                                                                        | `src/` tied to Electron's Node and off Bun; the page a privileged window, not a protocol client |

How far, for now:

| Option                                           | For                                          | Against                                                                          |
| ------------------------------------------------ | -------------------------------------------- | -------------------------------------------------------------------------------- |
| **Linux, started from the app menu, no package** | The smallest step that needs no command line | Runs from the repository, with Bun and its dependencies installed                |
| An installable Linux package too                 | Runs without the repository                  | The agent bundled with Bun (`bun build --compile`, about 84 MB) beside the shell |
| Packages for all three systems                   | The end goal                                 | Systems never tried; signing on macOS and Windows                                |

## Trade-off analysis

Electron costs size and a second run-time, and buys the one engine the page is known to work in. Every other shell would make the first desktop step a port of the page to a new engine as well. Keeping the agent a separate process means the window adds nothing to `src/` and changes nothing at the boundary ADR-0009 drew: the window is a client like a browser tab.

Letting the agent, not the shell, show a file costs a menu we draw ourselves and three small adapters, and keeps the rule that the user can see everything the harness does. The calls are the same ones Electron would make; the difference is that ours land in the log. Starting from the app menu without a package is the shortest path to a window without a command line. A package comes when the owner wants the program away from the repository.

## Consequences

- The repository gains `desktop/`, with Electron as its one dependency, recorded here. _It brought a second copy of Node's type definitions, `@types/node` 24.19.2 beside the 26.6.6 Bun's types use; a reference to `node` inside Bun's types found Electron's copy, and with both loaded `main` failed its typecheck from increment 3 on, which a parent folder's older `node_modules` hid in the session's worktree until the owner's `bun install` on 2026-11-16. So the root's dev dependencies pin `@types/node` to 26.6.6, the version Bun's types use: TypeScript then takes that one copy for every reference. Move it with `@types/bun`._
- The agent gains a command and its events, and its first child process that no tool asked for: the file manager's call. It runs only when the user asks, and the log records it.
- The page gains its first context menu, a component later panels can reuse.
- **Not covered:** packages, updates, a tray icon, the system's notifications, more than one window, signing.

## Seen live

On 2026-11-16 (increment 1), on KDE Plasma under Wayland: the agent's `gdbus` call to `ShowItems` ended in 262 ms, and Dolphin showed the session's file selected, in front of every other window by the owner's word, though the agent passes no activation token. Only this desktop has been tried.

## Added after the design

On 2026-11-16, after trying increment 3, the owner asked for the window without its title bar, the page taking over its buttons (increment 3b). The window opens with `frame: false`; the page's bar moves it (`app-region: drag`, its controls `no-drag`) and ends with minimize, maximize and close, drawn by the page; and a preload script gives the page one object, `window.desktop`, whose calls reach the shell over Electron's own messages, which the shell answers only from its own window. The page gets nothing else of Electron, and moving or minimizing the window is not an action of the harness, so none of it is an event. In the window the bar shows the folder's name where the address was.

After the owner's first try (G2 increment 5), the window's own menu is gone: a window without a frame shows no menu bar on Linux, so Open folder… could not be reached. The folder became a button in the page's bar, calling the bridge's `openFolder`, which the shell answers with its folder dialog and the agent started again there; the menu's keys are kept by the shell itself (Ctrl+R, Ctrl+Shift+I or F12, Ctrl+O). The folder stays per window; a folder per session, the agent working in several at once, is left to a later milestone. _Replaced the same day by [ADR-0034](0034-each-session-has-its-own-folder-and-its-agents-start-from-the-session-panel.md): each session has its own folder, chosen in its Session panel, and the window has none of its own._

## Revisit when

- A package is wanted: how the agent and the shell are bundled, Bun with them.
- The page should open more than one project: one agent per window, or one agent with several folders.
- Tauri 3 is released with its Chromium run-time (CEF): the argument from the engine falls away, and size counts again.
- macOS or Windows is tried. _Windows is being tried from 2026-11-25, natively: [ADR-0058](0058-transparentty-runs-on-windows-itself.md)._
