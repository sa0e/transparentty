# transparentty

A hand-built LLM agent harness (a coding agent with a plain terminal interface and a graphical one in the browser), written as a learning exercise. The name is the goal: transparency, in a TTY. The goal is understanding, not speed. The roadmap and design live in `docs/`.

Before starting work, read `docs/agents/next-session.md`: it holds the handoff notes from the previous session (current state, environment gotchas, open design questions). Rewrite it when ending a session, following the steps under "Ending a session" below.

## Working agreement

Work in builds: each one a batch of changes worth the owner's time to try, not one small diff. For each build:

1. **Brief** — what the build does, and the decisions it needs from the owner, before writing code.
2. **Build it**, with its tests.
3. **Proof** — run `bun run check` and show the real output.
4. **Documentation**, in the same change — the ADRs, `docs/architecture.md`, `docs/roadmap.html` (republished to its artifact) and the handoff notes. Keeping them current is the main focus.
5. **`todo.md`**, at the repository's root, in the same change — what the owner should check in the build, one box each, with the steps to take and what to expect. A build's section goes once its checks are done, and what they taught goes into the handoff notes.
6. **Stop** — wait for the owner's try and review. Do not start the next build unprompted.

Commit only when asked. Significant decisions get an ADR in `docs/adr/`.

The one exception is the nightly code review (`.claude/skills/nightly-code-review/`). When the owner invokes it, it runs unattended within its own fix limits. On its own branch it commits each fix, or a small group of fixes in one place. It may add or remove rows in the Known debts table of the handoff notes and update its `BACKLOG.md`. It pushes its branch and opens a PR. The unattended run never touches `main`: `main` moves only in the morning, by a fast-forward, when the owner says so.

## Ending a session

When the owner says they are stopping, rewrite `docs/agents/next-session.md`:

1. Check the branch, whether it is merged into `main` and pushed, and the test count. State them first.
2. Keep the file's sections: where things stand, how the owner works, decisions not in an ADR, environment facts, what the live API taught us (split by how it was verified), known debts, what is left.
3. Remove notes that stopped being true; do not only append.
4. Repeat anything that lives outside the repository, such as an approved plan.
5. Label guesses as guesses.
6. Bring `docs/roadmap.html` up to date in the same step: where things stand, the state and commit of each increment, what is next. It is the owner's map of the milestones; publish it again to the same artifact (the link is in the notes).
7. Run `bun run format`, then `bun run check`.

## Commands

- `bun run check` — typecheck, lint, and tests (run before calling anything done)
- `bun run typecheck` / `bun run lint` / `bun test` — the individual steps
- `bun run format` — apply Biome formatting and safe fixes
- `bun run start` — run the CLI entry point
- `bun run gui:build` — build the graphical interface into `gui/dist/`; `bun run start --serve` then serves it
- `bun run desktop` — build the page and the desktop shell, then open the window (ADR-0033); it asks once which folder the agent works in, and remembers it
- `bun run desktop:install` — add transparentty to the app menu, starting the window from this checkout; it names the two files it writes
- `./update.fish` — the owner's one command after `main` moves: install, build, and refresh the app-menu entry; `./update.fish help` lists its steps (`install`, `build`, `menu`, `check`, `open`, `reset`). Never run its `menu` step from a worktree: it would point the app menu at the worktree. Never run its `reset` step (or `--reset`) on the owner's folders: once they type yes, it deletes their prompts, profiles, sessions, their settings with their keys, and the window's state for good. Try it only with `HOME`, `XDG_DATA_HOME` and `XDG_CONFIG_HOME` all pointed at a stand-in

## Architecture rules

- Ports and adapters. `src/core/` is pure: no HTTP, filesystem, terminal, or `process` access. Everything else depends on core; core depends on nothing.
- All wiring happens in `src/main.ts` by constructor injection. No DI container, no module-level singletons.
- Conversation history is append-only. Never mutate or reorder past messages.
- Tool failures are returned to the model as error results, not thrown.
- Model-produced tool input is validated against its schema before execution.
- Transparency is the guiding principle: anything the harness does (requests, responses, tool calls, permission decisions, retries, context changes) must be observable as an event. Do not add behaviour the user cannot inspect. Always redact credentials.

## Conventions

- Use web-standard and `node:` APIs only; avoid `Bun.*` APIs outside tests and scripts so the code stays portable.
- Presentation lives only in `src/ui/` (the terminal) and `gui/` (the graphical interface). No ANSI codes, colours, or display formatting elsewhere, and UI code styles through semantic tokens, never hard-coded colours. A polished, themeable UI is a later goal; do not build it early, but do not block it.
- Dependencies are added only when first needed, and each one needs a stated reason. `src/` has one run-time dependency, `@anthropic-ai/sdk`, Anthropic's only client, imported only by `src/providers/anthropic/provider.ts` (ADR-0040, ADR-0041); the core has none. The GUI has its own in `gui/package.json` and the desktop shell its own in `desktop/package.json`, each recorded in an ADR. Anthropic's request body and the reading of its events are ours; the OpenAI-compatible endpoint's and Gemini's HTTP and SSE parsing (ADR-0052), the harness's retries, and JSON-RPC are hand-written on purpose.
- Unit tests sit next to their source as `*.test.ts`; shared fixtures live in `test/fixtures/`.
- Tests must not hit the network. Live smoke tests are opt-in behind an environment variable. The one exception is the listener's own tests (`src/server/listener.test.ts`), which open a socket on loopback at a port the system picks; no other test opens a socket.
- Never read, print, or commit `.env` or the settings file, `~/.config/transparentty/settings.json` (ADR-0049; on Windows `%APPDATA%\transparentty\settings.json`, ADR-0058): both hold the owner's keys. The program reads the settings file from `$XDG_CONFIG_HOME`, else on Windows `%APPDATA%`, else `~/.config`, so run it for a test only with `XDG_CONFIG_HOME` pointed at a stand-in.
