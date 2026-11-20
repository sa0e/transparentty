# ADR-0010: The GUI is built in React and served by the agent

**Status:** Accepted
**Date:** 2026-11-11
**Deciders:** Project owner

## Context

[ADR-0007](0007-graphical-interface-in-web-technology.md) decided on a graphical interface in web technology and left the framework to the increment that builds the first panel. [ADR-0009](0009-local-protocol-and-its-security-boundary.md) built the local protocol and refused every request that carried an `Origin`, which shut out all web pages until it was decided where the GUI's pages come from. This increment builds the first page, so both questions are due, together with how the page gets the token.

The owner's background is C# and WPF, not web development. The project's rules ask that each dependency have a stated reason, and `src/` has none at run time.

## Decision

Chosen by the owner:

1. **The GUI is built in React.**
2. **The agent serves the GUI's pages itself**, from the `--serve` listener. There is no separate development server.
3. **The page gets the token from the address the agent prints**, which ends in `#token=…`, with a field to paste it when the page is opened without it.
4. **A fixed token can be set in configuration** (`TRANSPARENTTY_SERVER_TOKEN`, at least 32 characters). The owner asked for this. With it, nothing secret is printed and the token is pasted once per tab. Without it a token is made for every run, as before.
5. **All of it arrives in one increment.**

Proposed alongside, shown to the owner in the brief and not objected to:

6. **The GUI lives in `gui/`**, a workspace with its own `package.json`. Its run-time dependencies are `react` and `react-dom`; `src/` still has none.
7. **Bun builds it** (`bun run gui:build`) into `gui/dist/`, which is not committed. There is no other build tool.
8. **The GUI imports pure code from `src/core/`**: the event types, the accumulator and the SSE parser, which moved from `src/providers/` to `src/core/` because two directories now use it.
9. **Each panel has a view model that is a fold over the event log**: a pure step function, tested without a browser. A component only draws the result. The page keeps its own copy of the log (`event-store.ts`).
10. **Components have no unit tests.** They are checked by running the page.

What this changes in ADR-0009:

11. **The Origin rule is now: no `Origin`, or exactly `http://` followed by the request's own `Host`.** A page the server served is the only page allowed. Nothing is configurable and no CORS header is ever sent.
12. **Pages are served without the token**, after the Host and Origin checks, because a browser cannot send a header when an address is opened. They are the program's own code and hold no secret. `/events` and `/commands` are decided before any page is looked up, so a built file can never stand in for them.
13. **Pages are read into memory when the server starts and served by exact path.** No file is read while serving.
14. **Every page carries a Content-Security-Policy** that allows scripts, styles and connections from the server itself only. Text from the model is given to React as text, never as markup.
15. **The page keeps the token in `sessionStorage`**, which lasts as long as the tab, and removes it from the address bar.

## Options considered

Framework:

| Option       | For                                                                                        | Against                                                                  |
| ------------ | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| **React**    | Bun builds it with no other tool; `tsc` checks it; every docking library supports it first | Least like XAML: no two-way binding, and hooks have rules of their own   |
| Vue          | Templates and two-way binding close to XAML; an official docking wrapper                   | Needs Vite and a second type checker (`vue-tsc`)                         |
| Svelte       | Closest to XAML; smallest output                                                           | Its Bun plugin was last published in March 2025; a young docking wrapper |
| No framework | No dependency; in the hand-written spirit of the project                                   | Every panel updates its own elements by hand                             |

Where the pages come from:

| Option                        | For                                                      | Against                                                              |
| ----------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------- |
| **The agent serves them**     | One address, so no cross-origin permission exists at all | No live reload: rebuild and refresh                                  |
| A separate development server | The page updates as files are saved                      | An allow-list of origins and answers to preflights; a wider boundary |
| Both                          | Comfort in development, one address in use               | Both sets of rules                                                   |

How the page gets the token:

| Option                        | For                                   | Against                                                     |
| ----------------------------- | ------------------------------------- | ----------------------------------------------------------- |
| **In the printed address**    | One step; the fragment is never sent  | The token is in the address bar for a moment                |
| Paste it into the page        | Nothing secret is ever in an address  | One more step on every start                                |
| **Fixed, from configuration** | Survives restarts; nothing is printed | A token that never changes is worth more to whoever sees it |

## Trade-off analysis

React was chosen over the option that would feel most familiar. What decided it is that it adds no tool to the build or the check, and that "the screen is a function of the state" is the same sentence as "a panel is a function of the event log". The logic (the stream reader, the event store, the view models) uses no framework, so changing this choice later means rewriting the components and not the logic.

Serving the pages from the agent keeps the boundary at one fixed rule. The cost is live reload, which matters less here than usual, and a development server can be added later without undoing this.

A fixed token trades the main property of the per-run token, that it dies with the process, for convenience. It is therefore opt-in, has a minimum length, and is never printed.

## Consequences

- The agent has a graphical interface: `bun run gui:build`, then `bun run start --serve`, then open the printed address.
- **The browser rules ADR-0009 rested on were tried in a real browser** (Chromium, from a page on another loopback port). A request with the token header was stopped at the preflight even with the right token. A plain form-style POST reached the server and was refused for its `Origin`. An image-style GET of the stream carried no `Origin` and was refused for its missing token. Not tried: DNS rebinding in a browser, and any other browser.
- **The built files are public to anything that can reach the port** and passes the Host and Origin checks. They must never contain a secret.
- **A script that ran in the page could read the token.** The policy and the text-only rendering are what prevent that; rendering markdown later needs its own decision.
- **With a fixed token, a page that reconnects after the agent restarts shows wrong data**: event ids start again and the page asks only for later ones. With a per-run token the page is refused instead and says so.
- React's development build is not used: the page is always built for production, with source maps.
- The conversation panel follows the newest text even when the reader has scrolled up, renders every turn, and shows text as plain text.
- `gui/dist/` has to be rebuilt after a change, and a running agent has to be restarted to serve the new files.
- The convention "presentation lives only in `src/ui/`" now reads "in `src/ui/` and `gui/`".

## Revisit when

- The panel workspace is built (the next increment): choose the docking library. Done in [ADR-0011](0011-panel-workspace-with-dockview.md).
- Markdown, code or diffs are rendered: decide how model output becomes markup without becoming script. _Decided for Markdown in [ADR-0045](0045-a-reply-is-drawn-as-markdown-by-elements-of-ours-and-never-becomes-markup.md) on 2026-11-20: it never does. A parser's tokens are read into a tree of ours, and each part is drawn by a React element with its words as text._
- A conversation is long enough to stutter: render only what is on screen.
- Sessions are persisted (Milestone 8): give the log an identity, so a page can tell a restarted agent from a dropped connection. _Planned in [ADR-0027](0027-a-session-is-the-event-log-on-disk-resumed-by-appending.md) on 2026-11-15, as for ADR-0009._
- The GUI is packaged: the desktop window reads the token from configuration itself. _Decided otherwise in [ADR-0033](0033-the-desktop-window-is-electron-around-the-agent-and-the-agent-shows-files.md) on 2026-11-16: the shell makes the token and hands it to the agent it starts, so nothing is read from configuration._
- Working on the interface by hand becomes common: add a development server with live reload, and the allow-list it needs.
