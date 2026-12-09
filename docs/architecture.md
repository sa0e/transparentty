# Architecture

Status: living document. Type sketches here are provisional; the code is the source of truth once a milestone lands. Decisions with real alternatives are recorded in [`adr/`](adr/).

## Purpose and scope

**transparentty** is a coding agent: started in a project directory, it holds a conversation with an LLM and lets the model read, search, edit files and run commands there, under the user's control. It has two interfaces: a graphical one with panels the user arranges, and a plain terminal one ([ADR-0007](adr/0007-graphical-interface-in-web-technology.md)). It is a learning project, so clarity of the mechanism beats feature count and performance.

The name comes from the original terminal-only plan (transparency, in a TTY). Whether it stays is undecided.

Out of scope: IDE integration, chat-gateway or multi-user operation, hosted execution, an always-on daemon, and runs started by anything other than the user (see [Direction after the landscape check](#direction-after-the-landscape-check)).

## Guiding principle: transparency

The user can see anything the harness does on their behalf, if they choose to. Nothing is hidden by design; detail is hidden only by default, to keep the screen readable.

What must be inspectable:

- **The exact request sent to the model**: system prompt, every message, tool definitions and parameters.
- **The response as received**: stream events, stop reason, token usage.
- **Every tool call**: the validated input, the permission decision and what produced it (a rule or a prompt), and the full result returned to the model.
- **Everything the harness does on its own initiative**: retries, injected context such as project instructions, the summaries and shortened results that stand in for what was said (compaction), the conversations of the subagents a boss starts, and later hook runs and MCP traffic.

How the design supports it:

- The UI learns everything through the `AgentEvent` stream, so anything worth seeing is an event. How much is shown is a rendering choice, not a separate code path.
- Each provider's request body is our own code ([ADR-0003](adr/0003-raw-http-before-sdk.md)). The OpenAI-compatible and Gemini adapters make their own HTTP calls; Anthropic's are made by the official SDK ([ADR-0041](adr/0041-anthropic-is-reached-through-the-official-sdk-alone.md)), through a `fetch` of ours. Either way the raw wire traffic is reported to an observer rather than pried out of a dependency.
- The append-only session log is a complete record of a conversation, not a summary of it.

Limits:

- **Credentials are redacted.** API keys and auth headers never appear in any view or log.
- **We can only show what the provider returns.** Some models return their reasoning summarized or not at all. The harness asks for reasoning summaries by default, reports thinking token counts with every reply, and says so when reasoning was withheld rather than hiding the gap.

The mechanism is built up incrementally. Its first piece, reporting raw HTTP traffic to a `WireObserver` and printing it behind `--wire`, is recorded in [ADR-0005](adr/0005-wire-observer.md); how a response is reported while it streams is in [ADR-0006](adr/0006-wire-observer-streaming.md). The harness sets every header a request goes out with, those the runtime's `fetch` would add beneath included, so the headers reported are the headers sent ([ADR-0042](adr/0042-the-harness-sets-every-request-header-so-the-log-shows-them-all.md)). Every event of a session that has begun, the wire traffic included, is kept in its file ([ADR-0027](adr/0027-a-session-is-the-event-log-on-disk-resumed-by-appending.md)) and inspected in the page's panels. The terminal has one switch of detail, `--wire`; levels beyond it are not designed.

## Requirements

**Functional**

- Streamed conversation with a model, against the Anthropic Messages API, any OpenAI-compatible Chat Completions endpoint, or Google's Gemini Interactions API ([ADR-0052](adr/0052-gemini-is-a-third-provider-reached-through-the-interactions-api-with-nothing-stored.md)).
- An agent loop: the model requests tool calls, the harness executes them and feeds results back until the model is done.
- Core tools: read a file, list files by a glob, search by a regular expression, write, edit, run a shell command (`read_file`, `list_files`, `search`, `write_file`, `edit_file`, `run_command`).
- A permission gate between the model's request and the tool's execution.
- Sessions: the event log kept on disk and resumed by appending ([ADR-0027](adr/0027-a-session-is-the-event-log-on-disk-resumed-by-appending.md)).
- A project's instructions, `AGENTS.md` at its folder's root, sent in the system prompt after the chosen prompt file ([ADR-0030](adr/0030-the-system-prompt-is-a-chosen-prompt-file-and-an-agent-names-one.md)).
- Prompt caching, with usage counted in tokens, not money ([ADR-0031](adr/0031-the-harness-places-two-cache-markers-and-counts-in-tokens.md)).
- Compaction: the turn so far summarized when the context nears a model's known window ([ADR-0044](adr/0044-when-the-context-nears-the-window-the-harness-summarizes-the-turn-so-far.md)), and, when the user asks, tool results shortened and old turns summarized ([ADR-0032](adr/0032-tool-results-are-rationed-as-edits-and-old-turns-summarized.md)).
- Subagents, which a boss starts with a tool call ([ADR-0039](adr/0039-a-boss-starts-a-subagent-with-a-tool-call-and-reads-its-last-reply.md)).
- Later: slash commands and skills, hooks, an MCP client.

**Non-functional**

- Transparent: every action the harness takes is observable on demand (see the guiding principle above).
- Pleasant to use: an elegant, smooth, customizable graphical interface is a goal in its own right, with theming as a late layer (see User interface below).
- Understandable: each layer small enough to read in one sitting, and testable without a network.
- Safe by default: nothing writes to the project or runs a command without passing the rules, and with no rule to decide, a write or a command asks first, and is denied when nobody can answer ([ADR-0025](adr/0025-writes-and-commands-ask-first-and-an-edit-checks-what-was-read.md), [ADR-0026](adr/0026-rules-decide-a-call-by-its-tool-and-main-argument-and-name-themselves.md)).
- Cancellable: a cancel command (Ctrl-C in the terminal) stops the model stream and any running tool promptly.
- Few dependencies: each one justified in writing.

**Constraints**

- One developer, no deadline, single machine (Linux).
- TypeScript on Bun, using only web-standard and `node:` APIs in `src/` ([ADR-0001](adr/0001-typescript-on-bun.md)). The graphical interface is a separate program with its own dependencies.

## Components

```
 desktop/ (Electron shell; you start it with bun run desktop, or from the app menu)
    │ opens its window, then starts the harness, bun src/main.ts --serve, as its child
    │ process, with the server's port and token in its environment, and keeps the last
    │ lines the harness prints, to show if it stops; once the harness answers, the window
    │ loads its address, the token after its #. window.desktop, an object the page can
    │ call, gives the page the window's buttons and the folder dialog
    ▼
 gui/ (React page in that window;                       terminal: bun run start "<prompt>"
    a browser tab is unsupported)                          ▲ printed        │ the prompt
    ▲ events: GET /events (SSE)  │ commands:               │ lines          │ and Ctrl-C
    │ lists: GET /sessions, …    ▼ POST /commands, …       │                │
 server/ (only with --serve): on loopback,              ui/: prints the     │
    checks the Host and Origin headers, and             EventLog, in every  │
    the token on all but the pages; serves              run, --serve too    │
    gui/dist; streams the EventLog; appends                                 │
    its own events                                                          │
    │ CommandHandler, and functions for the log, the lists and rule tries   │
    ▼                                                                       │
 src/main.ts (composition root) ◀───────────────────────────────────────────┘
    │ reads the environment, the settings file and each working folder's rules file,
    │ and writes the settings, prompt, profile and memory files when the page saves
    │ them, and a stock prompt file when one it needs is missing; keeps one session open
    │ at a time, with its EventLog and the Turns that createTurns(TurnsOptions) makes for
    │ it, both made again when another one opens; builds server/, ui/ and every adapter
    │ below; and calls these folders, which implement no core port:
    │   config/   the environment, the settings file, the rules file
    │   agents/   profiles and their memory files
    │   prompts/  prompt files and AGENTS.md
    │   system/   the file manager, and links opened in the browser
    ▼
 ┌──────────────── core/ (pure: no I/O, imports nothing outside itself) ────────────────┐
 │ turn           Turns: model → tools → model … until a reply asks for no tool, the    │
 │                user stops it, a model call fails for good, or the prompt has made    │
 │                its limit of model calls; waits for permission, retries, subagents    │
 │ history        History: what was said, worked out from the log by applyHistoryEvent  │
 │ selection      what the next request sends, and why the rest is left out             │
 │ agent-event    AgentEvent: each fact the harness records                             │
 │ event-log      EventLog: append-only, in memory                                      │
 │ stream-event   StreamEvent: a reply as an adapter streams it; accumulator folds      │
 │                those into an AssistantReply                                          │
 │ wire-observer  WireObserver: each HTTP exchange, credential headers redacted;        │
 │                wire-recorder writes it into the log                                  │
 │ mask           the keys and the token, masked out of every tool result               │
 │ retry, silence whether to send a failed call again; when to end a quiet one          │
 │ rules          which rule, if any, decides a tool call; try-rules: proposed rules    │
 │                tried on a session's past calls                                       │
 │ command        Command, parseCommand: what a client may ask                          │
 │ sse            the server-sent events parser, for providers/sse-stream and gui/      │
 │ (also)         relief, summary, cache, effort, models, totals, usage, system-prompt, │
 │                plan, question, …                                                     │
 │ (ports)        Provider (a ModelRequest in, StreamEvents out), RequestReader (reads  │
 │                a sent request back as an outline), Tool, EventListener (called with  │
 │                each event appended): implemented below; WireObserver: implemented in │
 │                core by wire-recorder, called by providers/; TurnsOptions,            │
 │                CommandHandler, Clock: filled in by main.ts                           │
 └┬────────────────────────────────────┬──────────────────────────────┬─────────────────┘
  ▼ Provider, RequestReader            ▼ Tool                         ▼ EventListener
  providers/                           tools/: 13 tools               session/
  ├ sse-stream: HTTP and SSE by hand,  read_file, list_files,         session-file: an
  │ for openai-compatible/, gemini/    search, edit_file,             EventListener that
  ├ observed-fetch: the fetch that     write_file, run_command,       writes each event as
  │ anthropic/ hands the SDK; both     clock, timer, remember,        a line of JSONL;
  │ report to the WireObserver         ask_user, update_plan,         sessions.ts: list,
  ├ anthropic/: our body and events,   delegate, message_subagent;    load, lock, archive,
  │ the SDK's HTTP and parsing         schema.ts: the check every     delete, called by
  ├ openai-compatible/: by hand        input passes; folder.ts: the   main.ts
  └ gemini/: by hand                   fence a file tool's path passes
    ▼ HTTP, out to each provider's API

 Everything from server/ down is one process, the harness, and ui/ runs in it too. The
 page, desktop/ and the terminal are outside it; the arrows into server/ and main.ts
 cross into it. A ▼ under core names the ports that the folder below implements; ui/
 and server/ follow the EventLog too. The harness starts processes of its own, a bash
 for each run_command and system/'s programs, and runs each search on a thread of its
 own. Every folder in src/ and gui/ imports core/; the page keeps its own copy of the
 log and folds it with core's own history, selection and totals. Beyond those imports
 and main.ts's, only config/ and agents/ import across folders: helpers from tools/ (a
 known debt). desktop/ imports no code from src/ or gui/; gui/ takes its icon from it.
```

The graphical interface (`gui/`, built with `bun run gui:build`; [ADR-0010](adr/0010-gui-in-react-served-by-the-agent.md)) runs in the desktop window, which starts the harness with `--serve` ([ADR-0033](adr/0033-the-desktop-window-is-electron-around-the-agent-and-the-agent-shows-files.md), [ADR-0034](adr/0034-each-session-has-its-own-folder-and-its-agents-start-from-the-session-panel.md)); a browser tab is unsupported. It is a workspace of panels the user arranges ([ADR-0011](adr/0011-panel-workspace-with-dockview.md)), read in three levels ([ADR-0035](adr/0035-the-page-is-read-in-levels-and-shared-panels-sit-on-a-rail-outside-the-session.md)):

- **What every session of a folder shares,** in sheets opened from a rail at the window's left edge: Profiles; Prompts; Rules; and Tools, the tools the run offers, each with its input and its use in the session in front. Settings sits at the rail's foot ([ADR-0049](adr/0049-settings-are-a-file-of-ours-set-from-the-page-with-the-environment-over-them.md)). A chat, a session with no folder, has no Rules or Tools ([ADR-0054](adr/0054-a-chat-is-a-session-with-no-folder-no-tools-and-its-own-prompt.md)).
- **The session:** the Session panel (Chat in a chat), with the session's folder and its agents as a tree, a split under the agent it was split from and a subagent under its boss, where an agent is chosen and a new one started; Calls, every tool call of the session; Events, the event log itself; Usage, what the session and each agent cost at list prices ([ADR-0056](adr/0056-the-usage-panel-shows-money-each-agents-cost-and-the-accounts-month.md)); and the Monitor, every agent at once ([ADR-0048](adr/0048-the-monitor-panel-shows-every-agent-live.md)).
- **The agent chosen in the Session panel:** Agent, its conversation, which streams, with a box to send a prompt and, while a reply is awaited, a button to stop it; History, everything that was said, with what one request did with each item: sent it, left it out and why, or was built before it existed; Context, each part of its next request with its whole text, opened from a piece of the Monitor's bar ([ADR-0053](adr/0053-the-context-panel-shows-each-parts-text-opened-from-the-monitors-chart.md)); Context-old, the desk, what the next request will hold, drawn as tiles sized by their text ([ADR-0020](adr/0020-the-context-is-drawn-as-a-desk.md)), and behind it each request that was sent, its settings and the items the model was given, with their sizes ([ADR-0012](adr/0012-context-panel-reads-an-outline-the-agent-records.md)); and the Inspector, which shows each of its HTTP exchanges as sent and as it arrived.

Each panel and sheet is a fold over the same log: each event in turn updates what it shows. A panel behind another tab stays in the page, hidden, so its scroll survives a switch of panel tab (ADR-0011, a dated note). A switch of session starts the page over; the window keeps, in memory, the agent each session showed and where its Agent panel was, and puts them back (`gui/src/places.ts`). The Profiles, Prompts and Settings sheets also read lists the server serves, as do the pickers that offer a profile or a prompt. A panel behind another tab takes in nothing until it is shown; the Events, Inspector and Calls lists draw only their newest rows, Events folding each run of a reply's pieces into one row, and those three and the Monitor have a switch that stops them recording, while the log goes on ([ADR-0051](adr/0051-a-list-panel-draws-its-newest-rows-and-can-stop-recording.md)). The History panel folds with core's own `applyHistoryEvent`, the function the harness builds its requests from. Context, Context-old and the Monitor read an outline of each request that the harness records as an event (`context_sent`); the provider adapter makes it from the bytes that were sent, so the page knows no provider's format.

The local protocol server (`src/server/`, started only with `--serve`; [ADR-0009](adr/0009-local-protocol-and-its-security-boundary.md)) serves that page and sends the event log to it. It also serves the lists of sessions, prompts, profiles and settings, tries proposed rules on the past calls of the open folder's saved sessions, and takes the page's commands (`core/command.ts`): a prompt, a stop, a permission's answer, a save, and the rest. It records the first 100 requests that fail its checks (the host, the origin, the token) as events; a command refused after the checks is only answered. The only web page it accepts requests from is one it served itself. The SSE parser lives in core (`core/sse.ts`), because the page and `providers/sse-stream.ts`, which reads the OpenAI-compatible and Gemini streams, both use it.

The wire reports reach the event log through a recorder (`core/wire-recorder.ts`); the turn (`core/turn.ts`) appends every prompt, every reply event, every tool run and the reply's outcome; `main.ts` and `server/` append events of their own; and the terminal interface (`ui/terminal-view.ts`) prints from the log alone. A turn asks for its reply through the `Provider` port (`core/provider.ts`), which three adapters implement: Anthropic's, the OpenAI-compatible endpoint's and Gemini's. It runs a prompt whether it came from the command line, from a client, or from a boss giving a subagent its task ([ADR-0039](adr/0039-a-boss-starts-a-subagent-with-a-tool-call-and-reads-its-last-reply.md)). `main.ts` wires these together and decides what a failed turn means for the process; it also does what the box lists under it, such as keeping one session open at a time and writing the files the page saves. Since Milestone 5 increment 5 a turn is a loop, step by step below; it has no limit of model calls unless the user sets one (Rounds per prompt in Settings, `TRANSPARENTTY_MAX_ROUNDS`; [ADR-0043](adr/0043-the-agent-works-until-the-task-is-done-and-added-text-is-a-prompt-file.md)).

**Dependency rule.** `core/` imports nothing outside itself. Every other directory may import `core/`, and none of them import each other. Two folders break the rule today, a known debt: `config/` and `agents/` use two helpers from `tools/`, the schema builder and `codeOf`, which reads a system error's code. `main.ts` is the only file that imports every folder. It builds each adapter, a provider with `new` and the rest with its folder's factory function, such as `createTools`, and hands them in by constructor injection, with a function in place of a constructor: the providers and the tools as the options of `createTurns` (`TurnsOptions`), and the terminal view and the session file as listeners of the `EventLog` ([ADR-0002](adr/0002-ports-and-adapters-with-canonical-messages.md)). `src/` has one run-time dependency, `@anthropic-ai/sdk`, which only `providers/anthropic/provider.ts` imports ([ADR-0041](adr/0041-anthropic-is-reached-through-the-official-sdk-alone.md)). The graphical interface lives in `gui/`, outside `src/`, with its own dependencies, and so does the desktop shell in `desktop/`, which imports no code from `src/` or `gui/`: it starts the harness as a child process. Like every other directory `gui/` may import `src/core/`, and it imports nothing else from `src/`; from `desktop/` it takes only the icon, a file and not code. It imports most of core's modules: the event and command types, the accumulator, the SSE parser, and the folds the page shares with the harness, such as history, selection, summary, cache, models and totals.

## One turn, end to end

1. A UI sends a prompt (the GUI as a command over the local protocol, the terminal from its command line, one prompt a run), and the prompt is recorded in the event log. The history is not a list the loop keeps: it is worked out from the log by one function in core ([ADR-0013](adr/0013-history-is-worked-out-from-the-event-log.md)).
2. The turn (`core/turn.ts`) asks the `Provider` to stream a reply to what the selection (`core/selection.ts`) sends of its agent's history, with the system prompt and the tool definitions. It records the model call first, then what it will send and what it leaves out and why (`context_selected`); what went out is recorded later, read back from the bytes (`context_sent`). If the context is near the model's window, the turn so far is summarized first, which core calls relief (`core/relief.ts`; [ADR-0044](adr/0044-when-the-context-nears-the-window-the-harness-summarizes-the-turn-so-far.md)).
3. The provider adapter builds the request body and maps the provider's events to normalized `StreamEvent`s. The HTTP request and the parsing of the stream are the official SDK's for Anthropic ([ADR-0041](adr/0041-anthropic-is-reached-through-the-official-sdk-alone.md)) and our own `providers/sse-stream.ts`'s for the OpenAI-compatible endpoint and Gemini ([ADR-0052](adr/0052-gemini-is-a-third-provider-reached-through-the-interactions-api-with-nothing-stored.md)); either way each exchange reaches the log through the `WireObserver`. A model call that fails for a passing reason before its reply begins (a lost connection, a silence, an error its adapter calls worth another try) is sent again after a wait that is recorded first (`retry_scheduled`), three attempts at most. A request refused as longer than the window brings relief once and goes again. Any other failure, or the last, ends the turn (`reply_failed`).
4. The loop records each stream event in the event log as a `reply` event, where every UI sees them, while the accumulator folds them into one assistant reply; the reply's end is recorded as `reply_completed`. The user can stop the turn at any point: the stop is recorded first (`cancel_requested`); a reply still arriving ends as `reply_cancelled`, a tool that is running ends as cancelled, and the tool calls not yet run are skipped, each recorded.
5. Once the reply has ended, the loop reads its stop kind, core's word for why it stopped (`core/reply.ts`); each adapter keeps its provider's own word beside it:
   - `end`: the turn is over. The next prompt the reply suggests is recorded, unless a boss gave the prompt ([ADR-0055](adr/0055-a-reply-may-end-with-a-suggested-next-prompt-which-the-harness-records.md)), and if rationing is on for the agent, the turn's tool results are rewritten shorter, as edits ([ADR-0032](adr/0032-tool-results-are-rationed-as-edits-and-old-turns-summarized.md)).
   - `tool`: if the prompt has made its limit of model calls, when one is set, the calls are skipped, each recorded, and the turn ends (`round_limit_reached`). Otherwise validate each requested input against its schema, then check the call against the rules (`core/rules.ts`): a deny rule refuses it; a tool that only reads is run without asking, and so is an agent's `remember`, which writes only its own memory ([ADR-0030](adr/0030-the-system-prompt-is-a-chosen-prompt-file-and-an-agent-names-one.md)); any other is run if an allow rule matches or the user allows it, and with nobody to ask, as in a run without `--serve`, it is denied ([ADR-0025](adr/0025-writes-and-commands-ask-first-and-an-edit-checks-what-was-read.md), [ADR-0026](adr/0026-rules-decide-a-call-by-its-tool-and-main-argument-and-name-themselves.md)). Execute what is allowed and record each run. The history makes **one** message of the round's results, with the role `tool`, in the order of the calls, and each adapter sends it in its provider's form (for Anthropic, one user message). Go to step 2, unless the turn was stopped.
   - `length`: the reply reached its output limit. The user's `output-limit` prompt file is sent as the next user message and the turn goes on, up to 3 times a turn; the calls the reply was cut off writing are not run ([ADR-0043](adr/0043-the-agent-works-until-the-task-is-done-and-added-text-is-a-prompt-file.md)).
   - `refused`, `window` (the context window filled during the reply), `other`: the turn ends as for `end`. The kind and the provider's own word are recorded, and both interfaces show the provider's word, or for `window` a phrase of their own.
6. Nothing more is needed to keep the turn: the event log is the record, and `session/session-file.ts` writes each event to the session's file as it is appended, one JSON line each ([ADR-0027](adr/0027-a-session-is-the-event-log-on-disk-resumed-by-appending.md)).

## User interface

There are two interfaces, and they are deliberately unequal ([ADR-0007](adr/0007-graphical-interface-in-web-technology.md)).

**The graphical interface** is the main one. It is a workspace of panels that the user opens, closes, resizes and arranges, read in the levels listed under [Components](#components): among them a conversation, the exact requests and responses, every event, the context and its token budget, tool calls with their permission decisions, the usage, and every agent live. It is where the transparency principle becomes usable, since requests, tool calls and decisions need somewhere to be inspected side by side with the reply. It is built in web technology, served by the harness, and shown in a desktop window of its own.

**The terminal interface** stays plain: one stream of lines, each harness action a line, the answer alone on stdout. It exists for piping, scripts, tests and machines without a display, and as a second consumer that keeps the event design honest.

What holds for both:

- **A UI is an adapter.** It reads `AgentEvent`s and sends commands. The core never formats text, picks a colour or knows what is displaying it.
- **Events carry meaning, not presentation.** An event says "tool call denied by rule X", never "print this line in red".
- **Events are the whole contract.** Each has an id, a kind, a time, the facts of what happened, and an optional parent: the earlier event it belongs under. An event carries no display text; each interface writes its own line from the facts. Events are serializable, because the GUI is another process ([ADR-0008](adr/0008-agent-event-envelope-and-event-log.md)).
- **Panels are views over one event log.** A panel opened late shows what already happened.
- **Styling goes through semantic tokens** (`muted`, `error`, `toolName`), resolved in one place per interface. A theme is a different set of values.
- **User-facing choices go through configuration** (layout, verbosity, key bindings) rather than constants, as each one comes up.

Decided in [ADR-0010](adr/0010-gui-in-react-served-by-the-agent.md): the GUI is built in React and the harness serves its pages. Each panel has a view model, a pure fold over the event log that is tested without a browser, and a component that only draws it. The rest was decided one ADR at a time:

- **The docking layout** is dockview ([ADR-0011](adr/0011-panel-workspace-with-dockview.md)).
- **The desktop window** is an Electron shell that starts the harness as it is and opens a window on its address. The page draws its own menus, and the harness, not the shell, shows files and opens links, so the log sees them; the shell opens only the folder dialog and works the window's buttons ([ADR-0033](adr/0033-the-desktop-window-is-electron-around-the-agent-and-the-agent-shows-files.md)).
- **A reply is drawn as markdown and never becomes markup** ([ADR-0045](adr/0045-a-reply-is-drawn-as-markdown-by-elements-of-ours-and-never-becomes-markup.md)). A parser's tokens are read into a tree of ours, and each part is drawn by a React element with its words as text.

Not decided: the theme format.

## Core types

These exist in `src/core/`; the code is the source of truth and this is a summary of the types the rest is built on. The sketches leave out `readonly` and most comments. Where a union has grown long, its members are listed by name, and the file holds the rest.

### The reply and its stream

`reply.ts`, `stream-event.ts`, `usage.ts`:

```ts
type AssistantBlock =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string; providerMetadata?: unknown }
  | {
      type: "tool_call"; // ADR-0023
      callId: string; // the provider's id for the call, which its result names
      name: string;
      input: string; // the JSON text as it arrived
      parsed?: ParsedInput; // what it holds, once the block has ended
      providerMetadata?: unknown;
    }
  | { type: "unrecognized"; providerType: string; raw: unknown };

type ParsedInput = { ok: true; value: unknown } | { ok: false; problem: string };

type AssistantReply = {
  id: string;
  model: string;
  blocks: AssistantBlock[];
  stop: StopKind; // "end" | "length" | "refused" | "tool" | "window" | "other": no provider's own word (ADR-0022)
  stopReason: string; // the provider's own word, kept beside it
  usage: Usage; // a count the provider did not report is undefined, never 0
};

type StreamEvent =
  | { type: "message_start"; id: string; model: string; usage: UsageUpdate }
  | { type: "block_start"; index: number; block: AssistantBlock }
  | { type: "text_delta"; index: number; text: string }
  | { type: "thinking_delta"; index: number; text: string }
  | { type: "tool_input_delta"; index: number; text: string } // a piece of a call's input, split anywhere
  | { type: "block_metadata"; index: number; providerMetadata: unknown }
  | { type: "block_stop"; index: number }
  | { type: "message_delta"; stop?: StopKind; stopReason?: string; usage: UsageUpdate }
  | { type: "message_end" }
  | { type: "unrecognized"; providerType: string; raw: unknown };
```

Blocks are addressed by `index`. Usage arrives in pieces as running totals and is merged in core. Anthropic's and Gemini's adapters map each wire record on its own and keep no memory between records. The OpenAI-compatible stream marks no block's start or end, so its adapter keeps a small, explicit state between chunks, in a pure step function ([ADR-0022](adr/0022-a-second-provider-chosen-per-conversation.md)). Anything else that needs combining is combined by the accumulator (`applyStreamEvent`, then `completeReply`). A call's input that is not JSON is the model's mistake, not a broken stream: `parsed` says so, and the call is answered with an error result rather than run.

### The event log

`agent-event.ts`, `event-log.ts`, `wire-recorder.ts` ([ADR-0008](adr/0008-agent-event-envelope-and-event-log.md)):

```ts
type AgentEvent = EventBody & { id: EventId; time: number; parent?: EventId }; // EventId is a number

interface EventLog {
  append(body: EventBody, parent?: EventId): AgentEvent;
  since(after?: EventId, limit?: number): readonly AgentEvent[];
  subscribe(listener: EventListener): () => void;
}

type EventBody =
  // Two of its kinds, for their shape:
  | {
      kind: "model_call_started";
      provider: string; // the provider asked, as its adapter names itself
      model: string;
      maxTokens: number;
      settings: Record<string, string>; // the adapter's own, such as Anthropic's thinking display
      reasoning: "while_unchanged" | "always" | "never"; // the provider's rule for reasoning that is sent back
      effort?: Effort; // ADR-0037
      fittedFrom?: number; // the output limit before it was fitted to the room the window had left (ADR-0044)
    }
  | { kind: "reply_completed"; stop: StopKind; stopReason: string; model: string; usage: UsageReport }
  | ...; // 97 kinds in all
```

Each kind holds the facts of what happened and no display text. By what they record:

- **The run:** `providers_available`, `tools_available`, `rules_available`, `server_started`, `server_request_refused`, `prompt_file_written`, `profiles_moved`, `prompt_moved`.
- **Sessions:** `session_started`, `session_closed`, `session_archived`, `session_unarchived`, `session_deleted`, `session_renamed`, `session_folder_set`, `session_folder_gone`, `session_write_failed`, `chat_opened`.
- **The providers' lists of models:** `models_asked`, `models_listed`, `models_unlisted`.
- **Anthropic's account, read with the Admin key (ADR-0056):** `account_read_asked`, `account_read`, `account_not_read`.
- **What the page asked the harness to do:** `file_show_asked`, `file_shown`, `file_not_shown`, `link_open_asked`, `link_opened`, `link_not_opened`, `folder_open_asked`, `folder_opened`, `folder_not_opened`.
- **A conversation and its settings:** `conversation_started`, `system_prompt_set`, `prompt_file_refused`, `agent_set`, `agent_renamed`, `agent_closed`, `cache_lifetime_set`, `effort_set`, `rationing_set`.
- **A prompt and its model calls:** `prompt_submitted`, `harness_message_sent`, `prompt_suggested`, `session_titled`, `context_selected`, `model_call_started`, `context_sent`, `reply`, `reply_completed`, `reply_failed`, `reply_cancelled`, `retry_scheduled`, `cancel_requested`, `round_limit_reached`.
- **The wire:** `wire_request_sent`, `wire_response_started`, `wire_response_chunk`, `wire_response_ended`, `wire_request_failed`.
- **A tool call:** `call_target`, `permission_asked`, `permission_answered`, `rule_added`, `tool_run_started`, `tool_run_output`, `tool_run_finished`, `tool_run_skipped`, `question_asked`, `question_answered`, `subagent_waiting`.
- **The context, edited:** `context_item_removed`, `context_item_restored`, `context_item_edited`, `context_item_reverted`, `item_pinned`, `item_unpinned`, `ration_started`, `ration_finished`, `ration_failed`, `summary_started`, `summary_proposed`, `summary_failed`, `summary_accepted`, `summary_undone`, `relief_started`, `relief_applied`, `relief_failed`, `relief_edited`, `relief_undone`.
- **What the user keeps:** `agent_saved`, `agent_deleted`, `memory_saved`, `prompt_saved`, `prompt_deleted`, `settings_saved`.

Ids are sequence numbers from 1, and order comes from them. The log is a tree ([ADR-0014](adr/0014-a-model-call-is-an-event-and-the-log-is-a-tree-under-it.md)): a `model_call_started` event names its prompt as its parent, and everything about the call names the call, which is the choice of context, each request, each step of the reply and its outcome. `createWireRecorder` is the `WireObserver` that appends wire reports, each under its request; one is made per model call, so each request is recorded under its call. A call that failed for a passing reason before its reply started is sent again after a wait, recorded as `retry_scheduled` under the call ([ADR-0016](adr/0016-a-call-is-tried-again-only-before-its-reply-starts.md)). An attempt that receives nothing for too long is ended by the harness and fails with a `SilenceError`, in `wire_request_failed` and then in `retry_scheduled` or `reply_failed` ([ADR-0017](adr/0017-a-call-that-goes-silent-is-ended-as-a-failure.md)). A request to stop a turn, `cancel_requested`, names the prompt ([ADR-0015](adr/0015-a-turn-owns-its-stop-and-a-cancelled-reply-is-its-own-outcome.md)). A reply ends with exactly one of `reply_completed`, `reply_failed` or `reply_cancelled`; a `UsageReport` leaves out the counts the provider did not report.

### Commands

Commands (`command.ts`; [ADR-0009](adr/0009-local-protocol-and-its-security-boundary.md)) are what an interface may ask for. They come from another process, so `parseCommand` checks one before anything acts on it. There are 43 kinds:

- **A conversation:** `start`, `prompt`, `cancel`, `fork`, `rename_agent`, `close_agent`, `set_effort`, `set_cache`, `set_rationing`.
- **Its context:** `remove`, `restore`, `edit`, `revert`, `pin`, `unpin`, `summarize`, `accept_summary`, `undo_summary`, `edit_relief`, `undo_relief`.
- **A tool call waiting on the user:** `allow`, `always_allow`, `deny`, `answer`.
- **Sessions:** `new_session`, `new_chat`, `open_session`, `close_session`, `reopen_session`, `delete_session`, `rename_session`, `choose_folder`.
- **What the user keeps:** `save_agent`, `delete_agent`, `save_memory`, `save_prompt`, `delete_prompt`, `save_settings`.
- **The providers and the system:** `list_models`, `read_account`, `open_folder`, `open_link`, `show_in_file_manager`.

```ts
type Command =
  | { kind: "prompt"; text: string; conversation?: EventId } // the page's must name one (ADR-0034)
  | { kind: "cancel"; conversation?: EventId } // without one, every reply being awaited
  | { kind: "remove"; item: EventId; conversation?: EventId }
  | ...;

// accepted: the event or events that recorded it. refused: why, in a word, such as
// "busy", "idle" or "unknown_item", sometimes with a detail.
type CommandOutcome = { accepted: EventId | EventId[] } | { refused: Refusal; detail?: string };
```

### The history

The history (`core/history.ts`, Milestone 3, [ADR-0013](adr/0013-history-is-worked-out-from-the-event-log.md)) is worked out from the event log by a fold, `applyHistoryEvent`. Two rules were decided with it:

- **A reply that failed or was cut off stays in the history as far as it arrived, marked as failed.** One that was cancelled stays the same way, marked as cancelled. The history is the record of what was said. What is sent to a model is decided in a step of its own.
- **A message and a block are named by the id of the event that started them:** a prompt's `prompt_submitted` event, a reply block's `block_start` event. A tool result, which has no such event, is named by the event that ended or skipped its run. The ids never change, and they are what a later change to the context will name.

```ts
type HistoryBlock = (AssistantBlock | ToolResultBlock) & { id: EventId };

type ReplyOutcome =
  | { status: "arriving" }
  | { status: "completed"; stop: StopKind; stopReason: string; usage: UsageReport }
  | { status: "failed"; error: ErrorDescription }
  | { status: "cancelled"; by: EventId };

type Message =
  | {
      role: "user"; // a prompt, or a message the harness added (ADR-0043)
      id: EventId;
      blocks: HistoryBlock[];
      source: PromptSource | "harness";
      prompt?: string; // for a message the harness added, the prompt file its text is from
      conversation?: EventId;
    }
  | {
      role: "assistant";
      id: EventId;
      call?: EventId; // the model call it came from
      conversation?: EventId;
      blocks: HistoryBlock[];
      outcome: ReplyOutcome;
    }
  | {
      role: "tool"; // one round's results, in the order of the calls they answer (ADR-0025)
      id: EventId;
      call: EventId; // the model call whose reply asked for the tools
      conversation?: EventId;
      blocks: HistoryBlock[];
    };

type PromptSource = "command_line" | "client" | "agent"; // "agent": a boss gave it (ADR-0039)
```

A prompt names the conversation it belongs to, and a fork starts one ([ADR-0021](adr/0021-a-prompt-names-its-conversation-and-a-fork-starts-one.md)); `lineOf` reads the history for one conversation.

### The provider port and the turn

The `Provider` port (`core/provider.ts`) takes a request in the harness's own terms and, with each call, the signal that can end it and the observer of its traffic. One turn of a conversation is `core/turn.ts`: it records the prompt, records each model call under it, chooses what of the history to send (`selectContext` in `core/selection.ts`) and records that choice as `context_selected`, asks the provider, records the reply's events and its outcome, runs the tools the reply asks for and goes round again, and refuses a second prompt in a conversation while one is being answered there. Two events describe each model call's request from two sides: `context_selected`, once for the call, says what was meant, before sending, and `context_sent`, once for each attempt, says what went out, read back from the bytes. A failed call ends the turn, except a request refused as longer than the window, which brings relief once and goes again ([ADR-0044](adr/0044-when-the-context-nears-the-window-the-harness-summarizes-the-turn-so-far.md)); the turn's end resolves, and nothing is thrown.

```ts
type ModelBlock =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string; providerMetadata?: unknown }
  | { type: "tool_call"; callId: string; name: string; input: string; providerMetadata?: unknown }
  | { type: "tool_result"; callId: string; text: string; failed: boolean };

type ModelMessage = { role: "user" | "assistant" | "tool"; blocks: ModelBlock[] }; // "tool": one round's results

type ToolOffer = { name: string; description: string; inputSchema: { [keyword: string]: unknown } };

type ModelRequest = {
  model: string;
  maxTokens: number;
  system?: string[]; // part by part, in the order sent (ADR-0030)
  tools?: ToolOffer[];
  messages: ModelMessage[]; // a provider's own settings live in its adapter (ADR-0022)
  noReasoning?: true; // the provider's list says the model takes no reasoning setting (ADR-0029)
  cache?: CacheLifetime; // "5m" | "1h": the two cache markers' lifetime (ADR-0031)
  effort?: Effort; // ADR-0037
};

type CallOptions = { signal?: AbortSignal; observer?: WireObserver };

// What a provider does with reasoning that is sent back (core/reasoning.ts). The core holds
// each rule as a pure function; an adapter only says which one is its provider's.
type ReasoningPolicy = "while_unchanged" | "always" | "never";

interface Provider {
  name: string;
  settings: Record<string, string>;
  reasoning: ReasoningPolicy;
  cacheMarkers?: true; // it takes cache markers (ADR-0031)
  windowsChange?: true; // its listed window can change between requests (ADR-0044)
  stream(request: ModelRequest, options?: CallOptions): AsyncIterable<StreamEvent>;
  listModels?(options?: CallOptions): Promise<ListedModel[]>; // ADR-0029
}

// What of the history goes into a request (core/selection.ts), and what was left out and why.
type OmissionReason =
  | "failed"
  | "cancelled"
  | "arriving" // the reply's events are still coming in
  | "removed" // the user took it out
  | "unmodelled"
  | "unanswered" // a call whose result is not sent
  | "unasked" // a result whose call is not sent
  | "unsigned"
  | "unbound" // it cannot go back as it is
  | "not_sent_back" // this provider never takes reasoning back
  | "other_model" // reasoning another provider or model wrote
  | "tools_changed" // reasoning written when other tools were offered
  | "system_changed" // reasoning written under another system prompt
  | "summarized" // a summary is sent in its place (ADR-0032, ADR-0044)
  | "empty";

// What the log holds, beside the history, that decides what is sent.
type ContextEdits = {
  removed: Set<EventId>;
  sentByCall: Map<EventId, EventId[]>;
  edited?: Map<EventId, Version>; // each edited item's version in force (ADR-0024)
  versionsByCall?: Map<EventId, Map<EventId, EventId>>;
};
// selectContext(history, { ...edits, reasoning: provider.reasoning, ... })
type Selection = {
  messages: ModelMessage[];
  sent: EventId[];
  edited: EditedItem[];
  omitted: { id: EventId; reason: OmissionReason }[];
};

type Submission =
  | {
      refused:
        | "busy"
        | "unknown_conversation"
        | "provider_not_set_up"
        | "unknown_prompt"
        | "no_provider";
    }
  | { accepted: EventId; finished: Promise<TurnEnd> };
type Cancellation =
  | { accepted: EventId[] }
  | { refused: "idle" | "stopping" | "unknown_conversation" };
type TurnEnd =
  | { completed: true }
  | { completed: false; cancelled: EventId } // the cancel_requested event
  | { completed: false; error: unknown };

type CancelSource = "client" | "interrupt" | "session_opened" | "boss";

type Turns = {
  submit(
    text: string,
    source: PromptSource,
    conversation?: EventId,
    beforeRecord?: () => void,
  ): Submission;
  cancel(source: CancelSource, conversation?: EventId): Cancellation;
  start(
    provider?: string,
    model?: string,
    prompt?: string,
    agent?: string,
    effort?: Effort,
    beforeRecord?: () => void,
  ): Start;
  fork(after: EventId, conversation?: EventId /* , and the same choices as start */): Fork;
  // And one method for each other command a conversation takes: remove, restore, edit, revert,
  // pin (which also unpins), setCache, setEffort, setRationing, summarize, acceptSummary, undoSummary, editRelief,
  // undoRelief, allow, alwaysAllow, deny and answer; busy() says whether any is answering.
};
```

### Tools

`core/tool.ts` ([ADR-0023](adr/0023-tools-run-in-a-loop-with-a-limit-checked-by-our-own-schema-builder.md)). Core's port takes a plain JSON Schema object and a check function, which a schema builder of our own, `src/tools/schema.ts`, makes from one definition; `defineTool` in `src/tools/define.ts` gives the tool's own code its typed input. A failure the tool expects is a result marked `failed`; anything it throws is caught by the runner and goes back to the model as a failed result too, unless the turn was stopped meanwhile, when the run ends as cancelled.

```ts
type Tool = ToolOffer & {
  check(input: unknown): { ok: true; value: unknown } | { ok: false; problems: string[] };
  readOnly: boolean;
  // The signal is the turn's stop.
  run(input: unknown, signal: AbortSignal, context: RunContext): Promise<ToolResult>;
  // For a tool that does not only read: what a run would do, worked out by only reading.
  preview?(input: unknown, signal: AbortSignal, context: RunContext): Promise<PreviewResult>;
  target?(input: unknown): Promise<Target | undefined>; // the main argument the rules match (ADR-0026)
  argument?: Argument; // what that argument is: a path or a command
  memory?: true; // an agent's memory tool: it writes that memory alone, without asking (ADR-0030)
  delegates?: true; // it starts subagents, so only an agent that is not one is offered it (ADR-0039)
};

type ToolResult = { text: string; failed: boolean; seen?: Seen; change?: FileChange };

// How a run ended, for its tool_run_finished event.
type ToolOutcome =
  | { kind: "done"; text: string }
  | { kind: "failed"; reason: ToolFailure; text: string } // "no_such_tool", "not_json", "input_refused", ...
  | { kind: "cancelled" };
```

## Invariants

- **History is append-only.** Past messages are never edited or reordered. Prompt caching is a prefix match, and current Anthropic models reject replayed thinking blocks whose surrounding history was altered. Compaction starts a new history from a summary instead of rewriting the old one.
- **Provider-specific data is opaque to the core.** Thinking signatures and similar fields ride along in `providerMetadata` and are replayed unchanged by the adapter that produced them.
- **Tool failures are data.** A failing tool returns `isError: true` to the model; it does not throw through the loop.
- **Model output is untrusted input.** Tool input is validated before execution, and tool-input JSON assembled from a stream is parsed defensively.
- **One cancellation path.** A single `AbortSignal` per turn reaches `fetch` and every tool. The turn owns the switch and records who asked before it sets it off ([ADR-0015](adr/0015-a-turn-owns-its-stop-and-a-cancelled-reply-is-its-own-outcome.md)). Built for the model stream; tools joined it in Milestone 5, whose runner turns a run the stop ended into an outcome of its own, `cancelled`.
- **Nothing happens off the record.** Any behaviour that changes what the model sees or what runs on the machine emits an event. A feature that cannot be made observable is not finished.

## Testing strategy

| Layer                      | How it is tested                                                                                                           |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| SSE parser, stream mapping | A recorded stream in `test/fixtures/anthropic/`, which the tests cut into pieces of every size, mid-line and mid-character |
| Agent loop                 | A scripted `FakeProvider` and fake tools; no network                                                                       |
| Provider adapters          | One shared contract suite every `Provider` must pass                                                                       |
| Tools                      | Real filesystem in temp directories                                                                                        |
| Permissions                | Table-driven rule evaluation                                                                                               |
| End to end                 | Opt-in live smoke tests behind an environment variable                                                                     |

Unit tests sit next to their source as `*.test.ts`. Tests never touch the network by default.

## Roadmap

| #     | Milestone                                                 | Main concept                                  |
| ----- | --------------------------------------------------------- | --------------------------------------------- |
| 0     | Scaffold and decisions                                    | Toolchain, ADRs                               |
| 1     | Hello, model                                              | Messages API request shape                    |
| 2     | Streaming                                                 | SSE framing, assembly as a fold               |
| G1    | Event log and first panels                                | One event stream, a process boundary          |
| 3     | Conversation                                              | History, cancellation, retry and backoff      |
| C1    | Remove and restore                                        | What a change to the context costs            |
| C2    | Fork                                                      | One log, more than one conversation           |
| 4     | Second provider                                           | What the abstraction must hide                |
| 5     | Tools and the agent loop                                  | Tool-use protocol, the loop                   |
| C3    | Edit and trim                                             | Changing what was said, between turns         |
| 6     | Core toolset                                              | Edit staleness, shell control, parallel reads |
| 7     | Permissions                                               | Policy between loop and tools                 |
| 8     | Sessions                                                  | Event log, resume                             |
| 9     | System prompt, project instructions and agent definitions | Prompt assembly                               |
| 10    | Caching and cost                                          | Prefix stability, usage accounting            |
| 11    | Compaction                                                | Context budgeting                             |
| G2    | The desktop window                                        | A shell around the agent; the system's calls  |
| G3    | Sessions with their own folder                            | A folder per session; agents from its panel   |
| O1    | Subagents                                                 | An agent delegates to child agents            |
| 12    | SDK swap                                                  | Testing the abstraction                       |
| A1    | The agent at work                                         | Working until the task is done                |
| A2    | Room to keep working                                      | Relief for a context that fills during a turn |
| G4    | Replies drawn as Markdown                                 | Model text drawn by our elements, not markup  |
| W1    | Windows, natively                                         | The system's assumptions, made explicit       |
| 13–16 | Slash commands and skills, hooks, MCP client              | Extension points                              |

Milestones 0 to 12, G1 to G4, C1 to C3, O1, A1 and A2 are complete. W1 is under way: its first build is built, its tests pass on the owner's Windows PC, and the window's checks wait for their try. 13 to 16 are not started. Each milestone begins with a short design discussion and may add ADRs.

The graphical interface has its own milestones, lettered so the numbered ones keep their numbers. G1 comes before Milestone 3 so that prompts and cancellation are built once, as commands from the GUI. Its increments, proposed and to be confirmed in its design discussion:

1. The `AgentEvent` envelope (id, time, kind, links) and the in-memory event log in core, fed by both the wire reports and the stream events. The log keeps each request as it was sent, so a request can later be rebuilt and sent again, not only shown.
2. The terminal interface rendered from the event log.
3. The local protocol: events out, a prompt command in. The server starts only when the user asks for it, binds to loopback, checks a token before the first message, and validates the Origin and Host of every connection. Built; the transport is server-sent events and POST ([ADR-0009](adr/0009-local-protocol-and-its-security-boundary.md)).
4. A GUI shell with a conversation panel. The framework is chosen here. Built, in React ([ADR-0010](adr/0010-gui-in-react-served-by-the-agent.md)).
5. The panel workspace (open, close, resize, arrange) and the inspector panel. Built, with `dockview` for the docking and an Events panel beside the inspector ([ADR-0011](adr/0011-panel-workspace-with-dockview.md)).
6. The context panel and the history panel. The context panel is the first layer of full control of the context (see the direction section below): every item of the request as it was sent, with its size, read-only. The context panel is built ([ADR-0012](adr/0012-context-panel-reads-an-outline-the-agent-records.md)). The owner moved the history panel to Milestone 3, where the agent first keeps a history.

G1 was complete but for that panel, which Milestone 3 has since built.

Milestone 3 was planned on 2026-11-11 ([ADR-0013](adr/0013-history-is-worked-out-from-the-event-log.md)). Its increments, each with a brief of its own:

1. History in core: a message type with roles, and the history worked out from the event log. Built; nothing uses it to send yet.
2. Requests that carry the conversation, sent through a `Provider` port in core. What a turn does moves out of `main.ts`. The owner split it in two, to keep a move apart from a change in behaviour:
   - 2a. The `Provider` port, the Anthropic adapter behind it, and the turn in core. Built. Behaviour is unchanged: a request still holds one prompt, and the program's output and its request bytes are identical to before.
   - 2b. The step from history to what is sent, and requests built from it. Built. A reply that failed is never sent, and its prompt is. Also left out: a reply still arriving, a block the harness does not model, a thinking block with no provider data to go back with it, and a message with nothing left to send. Each request gets an event, `context_selected`, that lists what was sent and what was left out, with the reason. One live run on 2026-11-11 confirmed that `claude-opus-5-5` accepts a second turn that replays the first reply's thinking block with its signature.
3. The history panel, and the context panel showing more than one item. Built. The panel shows every prompt and every block of every reply, and marks each against the request the reader chose, the same choice the inspector and the context panel share. A choice of what to send and its request are paired by the model call both name, since increment 4.
4. Links: each reply and each request names the prompt it serves. Built ([ADR-0014](adr/0014-a-model-call-is-an-event-and-the-log-is-a-tree-under-it.md)). A model call is an event of its own, `model_call_started`, under its prompt, and the choice of context, the requests and the reply hang under the call. The observer of HTTP traffic is given per call. Core's history, the Context panel and the History panel read these links; none of the three pairs events by order any more.
5. Cancellation: a cancel command, a button, Ctrl-C in the terminal. Built ([ADR-0015](adr/0015-a-turn-owns-its-stop-and-a-cancelled-reply-is-its-own-outcome.md)). A request to stop is an event, `cancel_requested`, and a stopped reply ends as `reply_cancelled`, a third outcome beside completed and failed. It is left out of later requests like a failed one. The fixed timeout is gone, so a stalled connection waits until someone cancels it; a timeout that counts silence is proposed for increment 6. The bar of the page says whether the agent is idle, working or stopping.
6. Retry and backoff, hand-written, every retry an event. Built ([ADR-0016](adr/0016-a-call-is-tried-again-only-before-its-reply-starts.md)). A call is sent again only before its reply starts, three times at most, waiting about one second and then two, or as long as the provider asks up to a minute. The adapter says what is worth another try, core holds the policy and the loop, and `main.ts` hands in the wait. Each wait is a `retry_scheduled` event that names the request that failed.
   - 6b. A timeout that counts silence. Built ([ADR-0017](adr/0017-a-call-that-goes-silent-is-ended-as-a-failure.md)). Each attempt is watched: when nothing has arrived on the wire for 60 seconds, a keep-alive counting as an arrival, the harness closes the connection and the call fails with a `SilenceError`. Before the reply has started it is tried again like a dropped connection; after, it is final. `TRANSPARENTTY_SILENCE_SECONDS` changes the limit, and 0 switches it off. A stream that sends keep-alives and nothing else is not caught.

Removing and restoring items of the context was planned for Milestone 3 and is now a milestone of its own, C1, which follows it. Its design discussion was held on 2026-11-12 ([ADR-0018](adr/0018-a-removal-is-an-event-and-its-cost-is-shown-before-it-is-made.md)). Any single item can be removed. A removal is an event, recorded at once, and it shapes the next request; the history is not touched. The harness works out from its own log which later thinking blocks a removal invalidates and leaves them out itself. The page warns before a removal that costs more than the item, and shows what the next request will hold. Its increments:

1. A live test, approved first: what the provider does with two user messages in a row, with an edited history, and with our own leaving-out. A script, no product code. Done on 2026-11-12; the answers are in [`research/2026-11-12-edited-history-probe.md`](research/2026-11-12-edited-history-probe.md). The owner's account enforces the provider's check by default, so a removal that left a later thinking block in place would have every request refused. Our own leaving-out was enough, and the rule for which blocks are invalid held in the four cases tried.
2. Whatever the test shows must change in what is sent today. Nothing does: two user messages in a row were accepted, and so was every other shape a removal can leave behind. This increment is empty.
3. Removal in core: the events, the commands, the selection with its new reasons, the terminal's lines. Built ([ADR-0019](adr/0019-a-providers-rule-for-reasoning-is-a-policy-the-adapter-picks.md)). The rule for which reasoning a removal invalidates is one provider's, so it is not a fact of the selection: core holds each known rule as a named policy, `bound` or `free`, the adapter says which is its provider's, and the policy is recorded with every model call. A removal is taken at any time and shapes the next request.
4. The page. First planned as buttons in the History panel; the owner asked for a desk instead, and it is in the Context panel ([ADR-0020](adr/0020-the-context-is-drawn-as-a-desk.md)), in two parts:
   - 4a. The desk, read-only. Built. With no request chosen the Context panel shows what the next request will hold, sorted into piles by kind: what the user said, the model's reasoning, its replies. Each item is a tile sized by its text, each pile says how much it holds, and a strip below holds what will not be sent, each with its reason. The page works it out with `selectContext`.
   - 4a2. A small graph under the desk for the item that is clicked: what it was written with, and what was written later with it in view, read from what each call recorded as sent. Built. Items that are off the desk stay in it, dimmed, with their reason; each side shows the nearest six and a count; every node chooses its item.
   - 4b. Throw away and Put back, below the desk beside the chain of the chosen item, with "Throw away this turn". Built. A change that costs more than the items it names is held in the page and shown before it is made: a bar says what it costs, and the items that would go with it are marked on the desk and in the chain. One that costs nothing else is made at once. With it every increment of C1 is built. The owner closed C1 on 2026-11-12.

C1 comes before the fork, and hands the removed set to the selection as an input so that a fork can later give each branch its own.

**The fork is milestone C2, and it is complete.** The owner closed it on 2026-11-13. A second prompt while a reply is arriving is refused. That rule is the harness's own: the provider keeps no conversation and would answer two requests at once. On 2026-11-12 the owner asked whether two prompts could go out together with a split in the history. They could, as a fork, and its design discussion was held the same day, after C1 closed ([ADR-0021](adr/0021-a-prompt-names-its-conversation-and-a-fork-starts-one.md)). A prompt names its conversation, which is an event of its own with an id that never changes. A split starts a new conversation after an item of another one. A second prompt is still refused while a reply is arriving, per conversation, so two conversations can each have a reply arriving. Each side of a split has its own desk: a split copies the desk as it stands, and a removal names its conversation. The page shows one side at a time, chosen in a panel of its own that every other panel but Events follows; the owner chose that over a switcher in the bar. The history that ADR-0013 describes becomes a reading of the log for one conversation. The first sketch here, a prompt that names the event it continues from, was the option not taken. C2 is the first half of "Fork, replay, compare" below. The name C2 is a proposal the owner has not been asked about; the context has its own milestones, lettered like the interface's. Its increments, each with a brief of its own:

1. Conversations in the log, and the history read for one of them. Built. The program starts one conversation when it starts, every prompt names it as its parent, and the turn builds its request from that conversation's line. The program's output and its request bytes are unchanged. By the owner's choice it already holds how a split is read, which nothing can produce yet and which has unit tests only.
2. The split in core: a command that starts a conversation after an item, a prompt and a request to stop that name a conversation, several turns at once, and what the terminal prints for a second reply. Built. A prompt that names no conversation goes to the first; a stop that names none, and Ctrl-C, stop every reply that is arriving; the terminal prints one reply as it arrives and holds the others until it has ended. One live run on 2026-11-13 confirmed that two requests at once that share a beginning with a signed thinking block are both accepted.
3. Removals per conversation, and a split that copies the desk. Built. A removal hangs under its conversation, and one that names none goes to the first. A split's event lists what its origin had thrown away of the line it takes over, so the copy is on the record. A `fork` can name the conversation it splits, since two conversations can share a beginning and differ in their desks.
4. The page, in two steps:
   - 4a. Seeing and choosing a conversation. Built. The owner replaced the switcher in the bar with a panel of its own, Conversations, which lists the conversations as a tree; every panel but Events follows the one chosen, and the prompt box, Stop, Throw away and Put back act on it.
   - 4b. Splitting from the page. Built: "Split after this" beside an item's chain under the desk starts a conversation from that item and switches the page to it. The owner placed it there for now; they expect the pass over the interface's look to reorganise the page.

What a prompt names was decided with orchestration in view, so that a worker's conversation needs no second answer (see "Direction: a boss and its workers" below). Nothing of orchestration is built in C2. Also outside it: starting again with another model, comparing two sides, joining two sides back together, deleting or naming a side, and keeping any of it across a restart.

**Milestone 4, the second provider, is complete.** The owner closed it on 2026-11-13. Its design discussion was held on 2026-11-13 ([ADR-0022](adr/0022-a-second-provider-chosen-per-conversation.md)). The second provider is the owner's OpenAI-compatible endpoint, and the aim is their own: nothing in the program specific to one provider. The adapter works out where the parts of a reply begin, as an explicit fold, so core's stream stays strict; an adapter keeps no hidden memory. A conversation names its provider and model, so one beginning can be answered by two providers; reasoning goes back only to the provider that wrote it. Each adapter keeps its own settings, and a model call records them. Whether the local endpoint's reasoning is sent back is decided by measuring what the server counts. Its increments, each with a brief of its own:

1. A second probe of the local endpoint that keeps the raw chunks: where a reply starts, the order of reasoning and text, the input counts with and without earlier reasoning, tool calls, two requests at once. A script, no product code.
2. Core made neutral, with Anthropic's behaviour unchanged. Built: a neutral stop reason beside the provider's own word, the model that answered recorded, the thinking setting moved into the Anthropic adapter, a reply without token counts completed and marked as not counted, and the reasoning rules renamed (`while_unchanged`, `always`). Proven by identical captures.
3. The part of the Anthropic client that is not Anthropic's, sending a request and reading its event stream, moved out to be shared. A move, proven by identical captures. Built: `src/providers/sse-stream.ts` sends, reads the stream and reports to the wire observer; an adapter brings its address, headers, body, record mapping (asked for per call, so it can be a fold) and its own reading of an error response.
4. The OpenAI-compatible adapter: its wire format, its stream translation as a fold, its request reader, its rule for reasoning, its configuration and limit on silence, with a recording from increment 1 as its fixture. Tried against the local endpoint. Built: `src/providers/openai-compatible/`. Its rule is `never`, so the selection leaves earlier reasoning out with the reason `not_sent_back`; a tool call is kept whole as an unrecognized event until Milestone 5. The owner changed the configuration: the program names no provider and no model, it has a list of the providers whose settings are present, each with its own model (`ANTHROPIC_MODEL`, `OPENAI_MODEL`), and until increment 6 the first in the list answers. The page folds a reply's reasoning into a small block once it is written.
5. A contract suite that both adapters pass. Built: `src/providers/contract.test.ts` holds one row per adapter and runs the same checks through the `Provider` port with the adapter's own recording: it names itself and its rule; it sends nothing before the first event is asked for and honours a stop; its recording becomes a reply that completes; it reports every exchange in order; its key reaches no report and no error, found by its text and not by header name; it says what may be tried again; and its request reader gives back every field it sent and the items the request meant. The shared stream code's own tests moved beside it (`src/providers/sse-stream.test.ts`), and the clients no longer take an observer of their own (ADR-0014, item 6).
6. The provider per conversation: a conversation names its provider and model, a split can name others, reasoning written by another provider is left out, and the page shows and chooses a conversation's provider. Built, as one increment by the owner's choice: the run records what it can ask as `providers_available` (each provider's name, model and rule, never a key); `conversation_started` names its `provider` and `model`; the `fork` command can name a provider, and a split that names none takes its origin's; the turns ask the conversation's provider with its own reader and limit on silence; the selection leaves out reasoning another provider or model wrote, as `other_model`, before the provider's own rule. The page shows each conversation's provider under its row, and "Split after this" has a choice beside it. After seeing it, the owner asked for a conversation that starts from nothing with a provider of its own: the `start` command, and "New conversation, answered by [list]" in the Conversations panel. Tried live: a beginning answered by Anthropic, a split answered by the local endpoint, and a split back to Anthropic, which took its own signed reasoning back after the detour.

**Milestone 5, tools and the agent loop, is complete: all six of its increments are built, and the owner closed it on 2026-11-14.** Its design discussion was held on 2026-11-13 ([ADR-0023](adr/0023-tools-run-in-a-loop-with-a-limit-checked-by-our-own-schema-builder.md)). A tool is described in the request; the model answers with a call and stops; the harness checks the input, runs the tool and sends the result back in a new request, and the loop goes on by itself while the model asks for tools, up to a limit of rounds per prompt. The first tools are a clock and a timer, which touch nothing, so no permission step is needed before Milestone 7. A tool writes its input once, with a small schema builder of our own shaped like zod, which gives its type, its check and the JSON Schema that is sent; no dependency is added. A tool run hangs under the model call that asked for it, and every model call of a prompt hangs under the prompt. Both providers translate calls and results from the start. Its increments, each with a brief of its own:

1. A probe, a script with no product code, approved first: Anthropic with tools and thinking, a result sent back, two calls in one reply and an error result; the local endpoint with two calls in one reply and a call with no reasoning before it. Its recordings become fixtures. Done on 2026-11-13; the answers are in [`research/2026-11-13-tool-calls-probe.md`](research/2026-11-13-tool-calls-probe.md). Both providers made two calls in one reply, a reply can begin with a call, and Anthropic refuses a call without its result and a result without its call, while the endpoint takes either.
2. A call arrives: the block, the delta for its input and the stop word in core, translated by both adapters, and shown in the terminal and the history. No tools are sent yet; it is proven with the recordings, and the contract suite gains checks for calls. Built: a `tool_call` block that holds the provider's `callId`, the tool's name, its input as the text that arrived, read once the block has ended, and whatever else the provider sent with it; the stop word `tool`; a call left out of requests as `unanswered` until increment 5; one line in the terminal for each call once it has ended.
3. The schema builder in `src/tools/`: definitions for the few kinds the tools need, a check whose problems name the field, the JSON Schema it sends, and the type it gives. Tested on its own; its brief may split it in two. Built, as one increment: `src/tools/schema.ts`, used as `s.object({ seconds: s.integer({ minimum: 1, maximum: 60 }) })`, with an object, text, a whole number with limits, a boolean, a choice of words, an array and optional fields, each option named after the keyword it is sent as. The check converts nothing, refuses a field the definition does not name, and gives every problem at once, each naming its field by path. Nothing uses it until increment 4.
4. The `Tool` port in core, and the clock and the timer behind it, run without a model. Built: `src/core/tool.ts` holds the port and `runToolCall`, which finds a call's tool, refuses input that is not JSON and any tool that is not read-only, checks the input and runs the tool. Nothing is thrown: a call ends done, failed with its reason and the text the model will read, or cancelled by a stop. The clock answers `2026-11-13T14:05:09+01:00 (Friday, Europe/Oslo)`; the timer waits through the wait the retries use. Tried by tests only; nothing in the program calls them until increment 5.
5. The loop: the tools in the request, results sent back in each provider's form, a call kept with its result by the selection, each run an event under its call, a stop that reaches a running tool, the limit of rounds, and the terminal's lines. A live run, approved first. Built, as one increment by the owner's choice: the events `tool_run_started`, `tool_run_finished`, `tool_run_skipped` and `round_limit_reached`; one round's results as a history message of role `tool`, which Anthropic gets as a user message of `tool_result` blocks and the endpoint as one `tool` message per result; a result for every call that did not run to its end, saying why; `TRANSPARENTTY_MAX_ROUNDS`, 10 by default. Tried live on both providers on 2026-11-13: two calls in one round, two rounds in a row, and a stopped run whose result went back with the next prompt were accepted on both.
6. The page: calls and results in the Conversation and History panels, and piles on the desk for the tools offered and the results that came back. Built: the Conversation panel keeps every round of a turn (it had dropped every round after the first since increment 5) and shows each call as a card with its state and result; the desk has a "Tool use" pile, each call next to its result, and a read-only "Tools offered" pile, from a new start event, `tools_available`; both request readers give tools, calls and results kinds of their own, which the Context panel lists with their sizes. At the owner's request, a Tools panel lists every tool the run offers, read-only or not, its input read into fields, its use this run and its schema. Built, as the mockup drew it, all four of the owner's answers the recommended ones: a call that waits shows "waiting for you" in the waiting colour, its preview's summary and diff, a field for words and Allow once and Deny, which send the `allow` and `deny` commands; a finished change is folded under its result as "The change · +2 −1"; a call whose ask is over and that changed nothing keeps "What it asked to do" folded; a running command shows its last 200 lines of output, kept scrolled to the newest. The page reads these from a fold of its own (`gui/src/calls.ts`). The bar says "Waiting for you" while any call waits, and the Tools panel marks a tool that does not only read "asks first". Diffs are drawn a line to a span, text and never markup.

Editing and trimming, which the table below had placed in Milestone 5, is a context milestone of its own after it, **C3**, by the owner's choice on 2026-11-13. **C3, edit and trim, is complete: all four of its increments are built, the second empty, and the owner closed it on 2026-11-14.** Its design discussion was held on 2026-11-14 ([ADR-0024](adr/0024-an-edit-is-a-new-version-of-an-item-made-between-turns.md)). Any text item can be edited, a prompt, a reply's text or a tool result, and a result is cut down by editing its text; a reasoning block and a call's input cannot be edited. An edit is an event, and the edited text is a new version of the item with the event's id, so the rule for reasoning sees the change without being touched and each request records which version it sent; putting the original back is an event too. Editing happens between turns: the switch that would have made the loop wait inside a turn is left to Milestone 6's design discussion, and so is throwing a tool off the desk. Its increments, each with a brief of its own:

1. A live test, approved first: an edited prompt, an edited reply and an edited tool result on Anthropic, each with the reasoning written after it, and whether a thinking block keeps fitting when only text after it in its own message changes. Done on 2026-11-14, ten requests; the answers are in [`research/2026-11-14-edits-probe.md`](research/2026-11-14-edits-probe.md). Each kind of edit made the provider drop exactly the reasoning written after it. Reasoning before the edited text, in the same reply, kept fitting. The request the selection will send was accepted with nothing set.
2. Whatever the test shows needs changing in what is sent. It may be empty, as C1's was. Empty: the test showed nothing to change.
3. Editing in core: a command and an event, the newest version sent in the item's place under its own id, putting the original back, a split taking over its origin's edits, and the terminal's line. Proven with a protocol client. Built:
   - **Commands:** `edit`, with an item and its new text, and `revert`, which puts the original back. Each is refused as `busy` while the conversation is answering, as `not_editable` for reasoning or a call, and as `no_change` when nothing would change.
   - **Events:** `context_item_edited` and `context_item_reverted`, each under its conversation.
   - **What a request records:** `context_selected` keeps item ids in `sent` and names each edited item's version in `edited`. The rule for reasoning is given the version's id where the item stands.
   - **Splits:** a split's `conversation_started` lists in `edited` the versions it takes over.
   - **The terminal:** a line with the new text, cut at 500 characters, and the sizes before and after.
4. The page: Edit beside Throw away on the desk, warning first when an edit costs reasoning, and an edited item marked in the panels that show it. Briefed with mockups first. Built, as the mockups drew it:
   - **Editing:** Edit beside Throw away opens the item's text under the chain for editing, with Save edit and Cancel. Saving asks first in the amber bar when reasoning would fall, worked out by the agent's own selection with a stand-in version.
   - **An edited item:** its tile shows the text sent, marked "edited", and the original stays under the text. "Put back the original" asks first too, and says what comes back.
   - **While the conversation answers:** both buttons are hidden, and a note says edits wait for the reply to end.
   - **The History panel:** a block sent as an edit is marked "sent, edited", with the text that went out under it.

**Milestone 6, the core toolset, is complete: all seven increments are built and tried, the last a live run on both providers, and the owner closed it on 2026-11-14.** Its design discussion was held on 2026-11-14 ([ADR-0025](adr/0025-writes-and-commands-ask-first-and-an-edit-checks-what-was-read.md)).

- **The tools:** six of them, which read, change and search files and run commands. `read_file`, `list_files` and `search` only read and run without asking. `edit_file`, `write_file` and `run_command` ask first, in the page, with Allow once and Deny; a run with no page denies them.
- **Where they reach:** only the folder the program was started in. Nothing reads or writes `.env`, and nothing writes under `.git/`.
- **The edit check:** an edit names the exact text to replace, which must appear once. The file must be unchanged since the model last read or wrote it in this conversation, checked by a hash in the log.
- **Commands:** each is a fresh shell, without the program's keys in its environment, with a time limit, live output, and a stop that ends its whole process group.
- **Results:** reads that stand together in a reply run at the same time. Results are capped and say what was cut, and there is no pause to cut them before the model reads them.
- **Not in this milestone:** throwing a tool off the desk.

Its increments, each with a brief of its own:

1. The review of the local server, before any tool that reads a file or runs a command is wired in: the program's secrets in the environment and in `.env`, a slow client's queue, the socket half's missing test, and decisions sent through the server. Fixes for what the tools make urgent; the rest becomes debts. Built: [the review](research/2026-11-14-local-server-review.md) found nine things. A client's event stream is now a cursor into the log, and the listener waits for the socket to drain, so a client that stops reading costs no copy of the log. The listener is tested over loopback, the one place tests may open a socket. The terminal writes out every control character but a line break and a tab. Two rules go to later increments: the program's own secrets are masked in tool results, and a decision names the wait it answers.
2. The read tools: the folder and the deny list, `read_file`, `list_files` and `search`, hand-written with `node:fs`, with their caps, and read-only calls in one reply run side by side. Split in two by the owner's choice, the boundary first:
   - **2a, built:** the folder and its path checks (`src/tools/folder.ts`), the deny list, `read_file` with numbered lines, and the program's own keys and token masked in every result, with a count on `tool_run_finished`. `tools_available` records the folder, the cap and the names masked. The cap is a setting, `TRANSPARENTTY_RESULT_CHARS`, 30,000 by default, by the owner's choice, to be tuned in use.
   - **2b, built:** `list_files` with a glob (`*`, `**`, `?`, `{a,b}`), folders marked with `/`; `search` with a JavaScript regular expression in a worker (`src/tools/search-worker.ts`), ended after `TRANSPARENTTY_SEARCH_SECONDS` (10 by default, a setting by the owner's choice) or on Stop, keeping what it found, and counting the lines the engine gave up on; one walk for both (`src/tools/walk.ts`) that skips `.git` and `node_modules` and never enters a link; and read-only calls standing together in a reply run side by side, their results placed at their calls' positions in the history.
3. The ask in core: the loop waits before a call that is not read-only, a command decides, the wait and the decision are events, a denial goes back as an error result, a stop ends the wait, and the terminal prints a line. Proven with a protocol client. Built: a call is checked first (`prepareToolCall`), and one whose tool does not only read then waits (`permission_asked`, under the model call). A client answers with `{"kind":"allow","ask":N}` or `{"kind":"deny","ask":N,"text":"…"}`, recorded as `permission_answered`; an answer to a wait that is not open is refused as `not_waiting`. A denial is a `tool_run_skipped` with the reason `denied` and the user's words, which the model reads quoted; a run without `--serve` denies at once as `nobody_to_ask`; a stop ends the wait as a stopped call. The terminal prints the wait and its answer, and the page no longer ends a turn on a denial. Tried with a throwaway tool that asks, through the real server, not committed.
4. `edit_file` and `write_file`: the exact text, the record of what each conversation read or wrote, the check against it, and a diff recorded for every write. Split in two by the owner's choice:
   - **4a, built:** `edit_file {path, old_text, new_text, replace_all?}` (the owner chose `replace_all`, against my recommendation of one place per edit) and `write_file {path, text}`, both asking first. A run is told what its conversation last read or wrote of each file (`RunContext.seen`), kept by the turn from `tool_run_finished.seen`, which `read_file` now records too; a split starts knowing nothing. An existing file must be unchanged since; a new one needs no read. The folder checks a path to write (`resolveForWrite`): its nearest existing part, links followed, nothing under `.git`. Every write records its hashes and a hand-written line diff in `tool_run_finished.change` (`src/tools/diff.ts`), masked like the text; the model is not sent it.
   - **4b, built:** a tool that does not only read may have a `preview` of its own beside `run` (the owner's choice over a dry-run flag), which only reads and gives a summary and, for a file, the change. `edit_file` and `write_file` share one `plan` each: the preview is the plan, the run is the plan and the write. The turn previews before it asks: a preview that fails is the call's failed run, with no ask; one that passes is recorded on `permission_asked` as `preview`, masked. The run checks again after Allow, so a file changed during the wait is refused. The terminal prints the summary on the wait line and the diff under it, up to 40 lines.
5. `run_command`: the process, its environment, its time limit, its stop, its output as events as it arrives, and its capped result. Built: `run_command {command, timeout_seconds?}` (`src/tools/run-command.ts`) runs a fresh `bash -c` in its own process group in the folder, with nothing on stdin and an environment from `main.ts` without `ANTHROPIC_*`, `OPENAI_*` and `TRANSPARENTTY_*` (the names left out are on `tools_available`). Its limit is a setting, `TRANSPARENTTY_COMMAND_SECONDS`, 120 by default, by the owner's choice; the model may ask for up to 600. A stop, the limit, or the shell's own end ends the whole group (`SIGTERM`, then `SIGKILL` after 2 seconds). A non-zero exit is marked failed, by the owner's choice. The result keeps the start and end of the output under the cap; the output as it arrives is `tool_run_output` events, held to whole lines and masked, up to 1,000,000 characters a run. Its preview is the command, the folder and the limit. The terminal prints only the result line, by the owner's choice.
6. The page: the ask with Allow once and Deny, a file change shown as a diff, and a command's output live.
7. A live run on both providers, approved first. Done on 2026-11-14, once the dry run passed: five prompts on each provider, the asks answered by a fixed plan ([the record](research/2026-11-14-tools-live-run.md)). Every tool and the ask worked on both; both models followed a denial's words, and both had an edit refused before the ask after a hand edit, then read again and edited. Anthropic: 14 requests, about 21 cents. Nothing needed fixing.

**Milestone 7, permissions, is complete: all four of its increments are built, and the owner closed it on 2026-11-15.** Its design discussion was held on 2026-11-14 ([ADR-0026](adr/0026-rules-decide-a-call-by-its-tool-and-main-argument-and-name-themselves.md)).

- **What a rule matches:** a tool and its main argument, a file tool by a path glob and `run_command` by its first words. An allow rule for a command matches only one simple command, with no chaining, substitution or redirection.
- **How a call is decided:** the built-in list first, which no rule lifts; then deny rules; then allow rules. Only if none decides is the user asked. Every decision names what made it, a rule by its id.
- **The rules file:** `.transparentty/rules.json` in the folder, read at start; no tool may write it.
- **"Always allow"** on an ask makes a rule for this run only, so nothing lasting changes through the local server.
- **Not in this milestone:** trying a rule against past decisions waits for sessions (Milestone 8), by the owner's choice.

Its increments, each with a brief of its own:

1. Rules in core: the rule, its matcher (a path glob on the path every link leads to; a command's first words, one simple command for an allow rule), deny before allow, and a decision recorded as `permission_answered` with `by: "rule"` and the rule's id, a deny rule's reason read by the model. Rules are handed to the turns; there is no file yet. Built, as one increment by the owner's choice: `src/core/rules.ts` with `ruleBook`, the glob moved into core, each tool's main argument (`Tool.target`), a deny rule checked before the preview and an allow rule after it, a rule's `tool` optional, and `list_files` and `search` leaving out what a deny rule covers, each result saying so. A deny rule for a command sees the command as written. The terminal names the rule.
2. The rules file: `.transparentty/rules.json` read at start, checked, listed by id on a start event, a bad file refusing the start with the reason, and `.transparentty` added to what no tool writes. Built, each answer the recommended one: `src/config/rules-file.ts` reads `{"rules": [ … ]}`, no file meaning no rules; the shape is checked by the schema builder and the meaning by `problemsOf` in core, strictly, against what each tool is matched by (`Tool.argument`); `rules_available` records every rule whole; the terminal names the rules in force; and a file that does not fit stops the start with every problem, before any request.
3. "Always allow" for the run: a command that answers an ask and adds a rule made from it, which lasts until the program stops, recorded as an event. Built: `always_allow`, whose rule covers a file's folder, by the owner's choice, or for a command the words the user names, which must begin it; `rule_added` under the answer, with an id `run-N` of its own; a rule that cannot be made refused with the ask left open; an open ask left open.
4. The page: the rules listed, each decision naming its rule on the call's card, "Always allow" beside Allow once and Deny, and a rule's text to copy into the file. Briefed with mockups first. Built, as the mockup drew it, each answer the recommended one: a Rules panel beside Tools, with each rule's source and use and the rules file with this run's rules added to copy; a tag under a call's head naming the rule that decided it; Always allow beside Allow once and Deny, with a field for a command's words that starts as the whole command.

**Milestone 8, sessions, is complete: every increment is built, the live check has run, and the owner closed it on 2026-11-15.** Its design discussion was held on 2026-11-15 ([ADR-0027](adr/0027-a-session-is-the-event-log-on-disk-resumed-by-appending.md)), and its resume was redesigned the same day, page first, by the owner ([ADR-0028](adr/0028-sessions-are-opened-from-the-page-and-the-app-opens-with-none.md)).

- **What a session is:** the event log of one sitting, written to disk as JSON Lines as each event is recorded, in the user's data folder outside the project, readable by the user alone. It may hold several conversations; a conversation is one line of prompts and replies, answered by one provider and model.
- **The app opens with none:** no session and no conversation. A session begins when its first conversation is started, with its provider and model chosen in the page.
- **Resume, from the page only:** every saved session of this folder is a tab, newest first, with its conversations nested inside it. One session is open at a time; opening another switches the running agent to it, and its file is appended to.
- **The model, from each provider's list:** the agent asks each provider which models it offers when the program starts and when the page's Refresh is pressed, and a conversation can be started with any of them (the owner's suggestion, in 2b's brief).
- **What is kept:** everything, request bodies whole; nothing is deleted automatically.
- **Reasoning across runs:** a conversation resumed with other tools sends none of its earlier reasoning to Anthropic.
- **Trying a rule:** every call records its main argument, and the Rules panel shows what a proposed rule would have decided in this folder's saved sessions.
- **A rule for the whole project, from the owner:** every command-line option has a page counterpart, eventually.

Its increments, each with a brief of its own:

1. The log on disk: a session for every run, its id on a start event, a file writer that appends each event as it is recorded, the folder and its setting, the file modes, the lock, and the server's event ids carrying the session. Built, each answer the recommended one: `src/session/session-file.ts` writes every event as a line as it is appended, under a folder named by the project's name and a short hash; the file opens once the start's checks pass; a failed write is recorded and the run goes on; the stream's ids are `<session>/<id>`, and the page starts over by itself on a new session. The lock moved to increment 2.
2. Resume, in three parts by the owner's choice ([ADR-0028](adr/0028-sessions-are-opened-from-the-page-and-the-app-opens-with-none.md)), and a fourth for the model, by their answer in 2b's brief:
   - **2a, the agent opens sessions:** no session and no conversation at start, a session begun with its first conversation and its file made then; a prompt that names none, with none open, starting one with the first provider; `GET /sessions`, listing this folder's sessions; a command that opens one, refused while a reply is written: the file loaded into a new log, a half-written last line left out, the lock, the start events recorded again, a turn left unfinished closed as if stopped, and the turns, the stream and the file switched to it; the terminal's one line. Proven with a protocol client. Built, as one increment by the owner's choice: no first conversation at start; `GET /sessions` behind the token; `open_session` with its five refusals; a seeded log; `session_closed` ending the streams on the log left; `closeUnfinished`; the lock given back on exit and on SIGTERM.
   - **2b, the page:** the sessions as tabs, newest first, their conversations nested; a conversation started with its provider and model chosen; a tab opened. Briefed with mockups first. Built, as one increment by the owner's choice: a strip of tabs between the bar and the panels, by their choice over a Sessions panel, a New session tab first and then every saved session by when it started, the open one drawn from the page's log; a tab opens its session with `open_session`, and a refusal shows under the strip; New session is a new command, `new_session`; with no conversation yet, "Answered by" above the prompt box offers each provider set up, and the first Send starts the conversation with the one chosen.
   - **2c, what a resumed conversation may send:** a change in the tools counted as a change before every reasoning block; a conversation whose provider is not set up refused with the reason. Built, each answer the recommended one: the tools offered at each call kept in the history and compared by content, reasoning written under others left out as `tools_changed`; `provider_not_set_up` for a prompt or a split that names no provider, a split that names one going on, and a note above the prompt box; a model no longer listed sent as it is; the live check of the tools rule put in increment 3.
   - **2d, any model of a provider:** the agent asks each provider for its models (`GET /v1/models` on both), when the program starts and from a Refresh button beside the picker, the request and its answer recorded like every other; each session's log records the list it was offered; the picker groups the models under their provider; `start` names the model. To settle in its brief: a server without a list, a request that follows what each model takes (Anthropic's list says which thinking a model accepts), and whether the model set in `.env` stays the first choice. Built, as one increment by the owner's choice ([ADR-0029](adr/0029-a-conversations-model-is-chosen-from-its-providers-own-list.md)), after both lists were asked for live: `listModels` on each adapter; `models_asked`, then the exchange, then `models_listed` or `models_unlisted`, at each session's start in a run that serves the page and on `list_models`; `start` and `fork` with a `model`, the one set up or one the newest list holds, else `unknown_model`; a conversation answered by its own model; no reasoning asked of a model whose list says it takes no adaptive thinking; one picker, grouped by provider, the `.env` model first, wherever a provider is chosen.
3. A live check of resume on Anthropic, approved first: a conversation with reasoning, the program stopped and started again, the session opened from the page, and a prompt that sends the earlier reasoning. With it, by the owner's choice in 2c's brief, a probe with one tool changed, which the guide says the reasoning's signature covers. Run on 2026-11-15, approved, about 7 cents ([the note](research/2026-11-15-resume-probe.md)): the probe confirmed the tools rule on both sides, and the same tools in another order as no change; the session was opened from its tab and every request accepted; Haiku 4.5 answered a request with no `thinking` field. Sending reasoning back after a restart was not exercised live: both of the program's first turns came back without reasoning, which the model chooses.
4. Every call's main argument recorded, and trying a rule in core: each saved call decided again with the proposed rules, and what differs from what happened. Built, each answer the recommended one: `call_target` recorded for every call before it is decided; `tryRules` in core, against a whole proposed rule set; older calls read from their input and marked; and a read-only `POST /rules/try` behind the token, proven with curl.
5. The page: trying a rule in the Rules panel. Briefed with mockups first. Built, each answer the recommended one: a Try area under the rules in force, the rules file's text to change, the calls that would come out otherwise by session, a call that would go through after being stopped marked, Show every call, and every problem with the rules listed.

After the milestone, on 2026-11-16, at the owner's asking: a session tab's close mark puts the session's file into `archived/` beside the others, and a Closed menu at the end of the strip reopens it or deletes it for good after a confirm; closing the open session's tab opens a new one first (a note on ADR-0028).

**Milestone 9, the system prompt, project instructions and agent definitions, has every increment built: 1 to 5, and 6, the live check, run on Anthropic alone, the owner's endpoint being out of reach from here. It is complete: the owner closed it on 2026-11-20, with seven others, in the words "Close all eight". Its design discussion was held on 2026-11-15** ([ADR-0030](adr/0030-the-system-prompt-is-a-chosen-prompt-file-and-an-agent-names-one.md)), with the owner's own design for prompts.

- **A prompt is a whole system prompt,** a Markdown file in a `prompts` folder: the user's, in their data folder, and the project's, `.transparentty/prompts/`, the project's winning on a shared name.
- **`system-prompt.md` is required:** written from a stock template when missing, the user's edits standing once made. The program's facts (the folder, the date) are placeholders in it, filled when a conversation starts; nothing of the program's is hidden. Since [ADR-0060](adr/0060-a-shipped-prompt-is-read-from-the-program-until-you-save-your-own.md) no file is written: a shipped prompt is read from the program until the user saves their own.
- **A conversation is started with a prompt, chosen beside its model;** the prompt chosen replaces `system-prompt.md`. A project's `AGENTS.md` follows it.
- **The system prompt is recorded when a conversation starts and fixed for it,** part by part, each a pile on the desk; a changed one is a change before every reasoning block (`system_changed`), as the tools are since increment 2c of Milestone 8.
- **An agent names a prompt, a provider and model, and a memory,** in the user's agents folder or the project's. It adds to its memory with a tool of its own, without asking, every addition an event.
- **Page first:** the Prompts and Agents panels write the user's folders, the server's first write path; the project's prompts and agents are edited as files.
- **Not in this milestone:** named scopes, and rules of the user's own across projects.

Its increments, each with a brief of its own:

1. The system prompt in core: the user's prompts folder, `system-prompt.md` written from the stock template when missing (the template and its placeholders designed in this brief), the project's prompts and `AGENTS.md`, a prompt chosen by `start` and `fork`, the parts recorded on one event when a conversation starts and sent as `system`, the `system_changed` rule, and each part a pile on the desk. Proven with a protocol client. Built, by the owner's choices: the draft template "now", to "fix later"; `{folder}`, `{date}` and `{platform}`; the parts sent separately; and the desk's pile in this increment rather than the next. Proven with curl and in the browser.
2. The page's prompts: a prompt chosen beside the model, and a Prompts panel that lists the user's and the project's prompts, shows each, and edits the user's, the server's first write path, reviewed. Briefed with mockups first. Built, each answer the recommended one: writes as commands, each an event (`save_prompt`, `delete_prompt`; `prompt_saved`, `prompt_deleted`); Delete, and Reset for `system-prompt`, which saves the stock template over it; the picker in all three places; and "use the new text" for a conversation already going later. A prompt emptied to blank space is recorded and not sent. Proven by the tests and in the browser, offline.
3. Agents in core: definitions in the user's and the project's agents folders, checked strictly and listed, and a conversation started with an agent, which names its prompt, provider and model. Built, its questions settled by me under the owner's rule for the run to Milestone 11: `<name>.json` with `description`, `prompt`, and optionally `provider` and `model`; `agent` on `start` and `fork`, given alone (since 2026-11-17 with a provider and model beside it, which replace its preferred ones: ADR-0030, decision 6); `agent_set` recorded under the conversation; a split keeps its origin's agent with its system prompt; a broken agent listed with its problems, not stopping the start. Proven by the tests and a protocol client offline.
4. Memory: an agent's memory read into its conversations as a part, and the tool that adds to it without asking, every addition an event. Built, its questions settled by me in the run: the memory a `memory` part last in `system_prompt_set`; `remember` offered only where there is a memory, so a call records the tools of its own conversation; run without asking, its run events the record. Proven by the tests and offline with a throwaway stand-in that asked for it.
5. The Agents panel: the user's agents listed, made, edited and deleted, the project's shown, and an agent's memory shown and editable. Briefed with mockups first. Built, its questions settled by me in the run, briefed in words without a mockup: your agent edited as a form (description, prompt picker, model picker), not JSON; three commands, each an event; a conversation started as an agent from the panel alone; deleting an agent keeps its memory. Tried in the browser, offline.
6. A live check on both providers, approved first: a conversation with a prompt and `AGENTS.md`, an agent that adds to its memory, and a new conversation with it that reads what it wrote. Run on 2026-11-16 under the run's pre-approval, on Anthropic alone: all three held, about 4.4 cents (`docs/research/2026-11-16-agents-live-check.md`); the endpoint refused the connection from this machine, so its part waits.

**Milestone 10, caching and cost, has every increment built: 1, the live probe, and 6, the live check, ran; 2 to 5 are built. It is complete: the owner closed it on 2026-11-20, with seven others, in the words "Close all eight". Its design discussion was held on 2026-11-16** ([ADR-0031](adr/0031-the-harness-places-two-cache-markers-and-counts-in-tokens.md)), in the owner's run to Milestone 11.

- **Two markers on every Anthropic request, placed by the harness and recorded:** one after the system prompt, shared by every conversation and split with the same start; one on the request's last block.
- **The lifetime is the user's, per conversation:** 5 minutes until changed, or 1 hour; chosen beside the model, and changeable while the conversation goes on.
- **Tokens only:** sent at the full price, read from the cache, written to it, generated; per request, conversation and session. No money.
- **The preview:** before a change, the desk estimates what the next request will read and write, with nothing sent.

Its increments, each with a brief of its own:

1. A live probe on Anthropic, within the run's budget: two markers as the harness will place them, both lifetimes, the counts in `message_start` and `message_delta`, a split reading the shared start, and an edit's cost, as C1's and C3's probes were built. Ran on 2026-11-16 (`docs/research/2026-11-16-cache-probe.md`): all nine expectations held, about 3.7 cents; the writes by lifetime arrive in `message_start` alone.
2. The markers in core and the adapter: the pure rule that places them, the conversation's lifetime (`start` and `fork` take one, a command changes it, each an event), each request's record of its markers, `cache_control` on the wire, and the writes read by lifetime. Proven with a protocol client. Built, my choices in the run: the lifetime an event of its own, `cache_lifetime_set`, which a split without one inherits through its origin; a provider says in its port whether it takes markers; `Usage.cacheWrite1hTokens`, read from `message_start`.
3. Token totals: per conversation and per session, read, written, at full price and generated, as a fold; the terminal says them. Built: `applyTotalsEvent` and `totalsOf` folding the counts of `reply` events and `reply_completed`; the terminal's line from a conversation's second request on, my choice, so a single reply keeps its one tokens line.
4. The preview: the desk's estimate of what the next request will read and write, and the change bar's estimate before a removal or an edit. Built: `applyCacheEvent` and `previewCache` in core, the desk's line under its summary, and the bar's sentence; the bar still asks only when reasoning would be lost.
5. The page: the lifetime chosen in the three places a model is, and changed on the desk; the markers on the desk; the totals in the Conversations panel. Briefed with mockups first. Built, briefed in words in the run: `LifetimePicker`, the desk's lifetime and markers lines, each row's totals and the session's. Tried in the browser, offline.
6. A live check on Anthropic: a long conversation read from the cache, a split, a change against its preview. Ran on 2026-11-16 (`docs/research/2026-11-16-cache-live-check.md`), about 2.2 cents: reads exact where an entry matched; the start estimated about 3% high after an edit or a split; the writes on the desk leave out the prompt still to be typed.

**Milestone 11, compaction, has every increment done: 1 to 4 are built, and 5, the live check, ran on Anthropic. It is complete: the owner closed it on 2026-11-20, with seven others, in the words "Close all eight". Its design discussion was held on 2026-11-16** ([ADR-0032](adr/0032-tool-results-are-rationed-as-edits-and-old-turns-summarized.md)), in the owner's run to Milestone 11, from the roadmap's summaries and the owner's own idea of rationing tool results.

- **Rationing, an option per conversation:** when a turn ends, each tool result it read is passed to a model the user chooses, with the prompt that started the turn, and its shorter text becomes an edit of the result, at once, which can be put back.
- **The rationing prompt is a file,** `ration.md` in the user's prompts folder, written from a stock template when missing.
- **Summaries next:** a run of whole turns replaced in what is sent by one summary item, edited before it is accepted; pinned items left alone.

Its increments, each with a brief of its own:

1. Rationing in core: the option and its model (a command, an event), `ration.md` and its stock template, the rationing call when a turn ends, recorded with its wire, and its answer as an edit; a floor below which nothing is rationed. Proven with a protocol client. Built: `set_rationing`, `rationing_set`, `ration_started`, `ration_finished`, `ration_failed`, `ensureRationPrompt` and `RATION_TEMPLATE`, the turn's `ration` after its last reply. Proven offline with a stand-in that played the rationing model: a 2,877-character result went out as 66.
2. Rationing on the page: the option and its model on the desk beside the lifetime; a rationed tile marked with the call that made it. Built: the desk's control and "rationed by" picker, `DeskView.rationers` and `rationed`, `DeskItem.rationedBy`, `editedText` saying "rationed by". Tried in the browser, offline.
3. Summaries in core: pins, a summary of a run of turns proposed by the chosen model, edited and accepted, and the selection that sends it in their place. Built: `src/core/summary.ts`, the summary events and commands, `summary.md`, the selection's `summarized` and the summary first in the next prompt's message. Proven offline: a turn that read a 2,877-character file went out as a 71-character summary.
4. Summaries on the page. Briefed with mockups first. Built, briefed in words in the run: a Summaries part on the desk (the turns by their first and last prompts, Ask for a summary, the proposal edited and accepted, each summary in force with Undo), Pin and Let it go on an item's chain, and the desk's own selection told the summaries, so their turns stand off it "in a summary". Tried in the browser, offline.
5. A live check: rationing and a summary on Anthropic, and on the endpoint where it can be reached. Ran on 2026-11-16 on Anthropic (`docs/research/2026-11-16-compaction-live-check.md`), about 4.3 cents: a result rationed from 8,315 to 108 characters kept what the next question needed; the model noticed the cut and checked again; a summary stood in for a turn.

**G2, the desktop window, has every increment built: 1, 2, 3, 3b, 4 and 5. It is complete: the owner closed it on 2026-11-20, with seven others, in the words "Close all eight". Its design discussion was held on 2026-11-16** ([ADR-0033](adr/0033-the-desktop-window-is-electron-around-the-agent-and-the-agent-shows-files.md)), from the owner's ask to move out of the browser, with a right-click menu and "open in explorer" on a session tab.

- **Electron as the shell,** in `desktop/` with its own `package.json`: its own Chromium, the engine the page has been tried in.
- **The agent does what the system does:** showing a file in the file manager is a command and an event; the page draws its own right-click menu, the same in a browser tab.
- **The shell starts the agent as it is** and opens a window on its address, the token handed over in the agent's environment; it stops the agent when the window closes.
- **Linux first, started from the app menu;** no package yet.

Its increments, each with a brief of its own:

1. Showing a file, in the agent: a command that names a session, never a path, its events, and the terminal's line; an adapter behind a port, injected in `main.ts`, for Linux (`ShowItems` of `org.freedesktop.FileManager1` through `gdbus`, else `xdg-open` of the folder), macOS (`open -R`) and Windows (`explorer /select,`). Tested with a stand-in for the child process, and tried once for real on the owner's machine, which opens Dolphin. Built: `show_in_file_manager`, `file_show_asked`, then `file_shown` or `file_not_shown` with every try, `src/system/file-manager.ts` and `sessionFileOf`. Tried on 2026-11-16: Dolphin showed the file selected, in front of every other window.
2. The page's right-click menu, and "Show in file manager" on a session tab: a menu component of the page's own, drawn through the semantic tokens, opened by a right-click, the context-menu key or Shift+F10, closed by Escape. Briefed with a mockup first. Tried in the browser. Built: `ContextMenu` and its pure placing and keys in `gui/src/context-menu.ts`, on the tabs and the closed sessions, and a note when showing fell short. Tried in the browser offline, with stand-ins for the file manager's programs; Shift+F10 itself not pressed for real.
3. The window: `desktop/` with Electron, a shell that starts the agent with a token in its environment and a port that stays the same, waits for it, opens the window on its address, shows the agent's error lines when it fails to start, and stops it when the window closes. The brief settles the folder the agent works in, which is the owner's choice, and how the shell picks the port. Built: the folder chosen once and remembered, the port kept while free, `desktop/src/` (`agent.ts`, `settings.ts`, `pages.ts`, `main.ts`) and `bun run desktop`. Tried offline through Chromium's debugging port; the folder dialog and Open folder… not tried.
   - 3b. A frameless window, asked for by the owner: no system title bar; the page's bar is the handle and draws minimize, maximize and close, reaching the shell through a preload script's `window.desktop`; the folder in the bar in the window. Briefed with a mockup. Built: `desktop/src/preload.ts`, `gui/src/desktop.ts`, `WindowButtons`, and the bar's styles in the window only; the bar shows the folder's name. Tried offline through the debugging port; dragging and resizing are the owner's to try.
4. The app menu: a desktop entry, with an icon, that starts the window without a command line, and its first install settled in the brief. Tried on the owner's machine from start to close: the window from the app menu, a session shown in Dolphin, the agent gone once the window is closed. Built: `bun run desktop:install` (the owner's choice of a one-time command), `desktop/src/entry.ts`, icon A, and the app ID `io.github.sa0e.transparentty` given to the window. Tried with a scratch data folder; the owner's own try waits for G2 on `main`. After the owner's install: the icon copied before the entry is written, and `@types/node` pinned at the root, since Electron's copy beside Bun's had broken the typecheck from increment 3 on.
5. The bar and the strip, after the owner's first try: the panels in one Panels menu with ticks; in the window the folder a button that opens the folder dialog and starts the agent there (the window's own menu, lost with its frame, replaced by the shell's keys); no event count; the tab's close mark inside it; New session last. Built and tried in the window offline; the folder dialog not tried.

**G3, sessions with their own folder, has every increment built. It is complete: the owner closed it on 2026-11-20, with seven others, in the words "Close all eight". Its design discussion was held on 2026-11-16** ([ADR-0034](adr/0034-each-session-has-its-own-folder-and-its-agents-start-from-the-session-panel.md)), from the owner's redesign after their first try of the window: a session tab with its own folder, a Session panel to manage it, and agents started only from there.

- **The words:** an _agent_ is what was called a conversation, a _subagent_ one started by another agent, a _profile_ what ADR-0030 called an agent you keep, and _the harness_ the background program the window starts. The log's event kinds keep their old names.
- **A session has its own folder,** chosen in its Session panel with the system's folder dialog while the session is new, fixed once its first agent starts; each tab names its folder.
- **One harness moves into the open session's folder:** its tools, rules, `AGENTS.md`, prompts, profiles and memories are read there again and recorded.
- **Agents start only from the Session panel;** the agent panel has no prompt box until one exists. The browser is unsupported.

Its increments, each with a brief of its own:

1. The harness in a session's folder: a new session's folder set by a command and recorded, refused once it has begun or when it is not a readable folder; opening a session moves the harness into its folder (the file tools, the rules file, `AGENTS.md`, prompts, profiles and memories read again, each recorded as at the start); the sessions of every folder listed, each with its folder. Proven with a protocol client. Built: `workspaceOf` and the open session's workspace, `choose_folder` and `session_folder_set`, `placeOfSession` and `listEverySession`, and a session whose folder is gone opened to be read (`session_folder_gone`, `folder_gone`); proven in scratch folders.
2. Agents only from the panel: from the window a prompt that names no agent is refused; the agent panel says to start one in the Session panel and shows no prompt box until one exists. The terminal keeps its one-shot prompt. Built: `no_conversation_named` in the window's commands, the prompt box only for a conversation, the empty panel's note and its button (`ShowPanelContext`); tried in the window.
3. The Session panel, briefed with a mockup first: the session's folder (Change… through the window's dialog while the session is new, fixed after), its agents as a tree, starting a new agent, and the session's actions; each tab naming its folder; the bar's folder button and the window's remembered folder gone. Built: the panel titled Session, its folder with Change… through the window's `chooseFolder`, its actions, each tab naming its folder, and a new window's first session in the folder used last; tried in the window, the dialog itself not.
4. The words on the page: Conversation becomes Agent, Conversations becomes Session, Agents becomes Profiles, and the page's other text to match. Tried in the window from start to close. Built: the window's words and the harness's refusals in the new words, and the profiles' folders renamed `profiles/`, the harness moving an `agents/` folder once (the owner's choice); tried in the window from start to close.

**O1, subagents, comes after G3** by the owner's choice, as a milestone of its own. **Its design discussion was held on 2026-11-18** ([ADR-0039](adr/0039-a-boss-starts-a-subagent-with-a-tool-call-and-reads-its-last-reply.md)), taking up "Direction: a boss and its workers" below. **All four of its increments are built, the fourth a live check, and it is complete: the owner closed it on 2026-11-20, with seven others, in the words "Close all eight".**

- **A boss starts a subagent with a tool call,** `delegate`, naming the task and one of the user's profiles (the owner's choice), which gives the subagent its prompt, provider and model; with none, it runs like its boss with the default prompt.
- **A subagent sees only its task,** has every tool an agent has, its asks coming to the user, and shows under its boss in the Session panel; its last reply is the call's result.
- **Mine:** the subagent's `conversation_started` under the call's run; one level; at most four at once for a boss; stopping a boss stops its subagents; `delegate` counts as only reading; the profiles listed in its description as read when the session's tools are made.

Its increments, each with a brief of its own:

1. The harness: `delegate`, the profiles in its description, a subagent started under the call, its turn, its last reply as the result, the limit of four, and the stop that reaches the subagents. Tested; tried with a stand-in. Built: `createDelegate` (`src/tools/delegate.ts`), `RunContext.delegate` and `Delegated`, `conversation_started.boss` and `History.bosses`, `offersFor` and `toolsOfferedIn` leaving `delegate` out for a subagent, `subagent_waiting`, and the stop as the boss's; the result a line naming the subagent, then its last reply; tried in the terminal with a stand-in.
2. The page, briefed with a mockup first: subagents under their boss in the Session panel, the `delegate` card naming its subagent and opening it, a subagent's view naming its boss, and a subagent expanded in a box of about five or six lines that scrolls (the owner's words). Built: `subagentsOf` (`gui/src/subagents.ts`), `SubagentLine` and `SubagentsContext` (`gui/src/subagent-view.tsx`), `CallView.subagent`, `ConversationRow.boss`, the status `delegating`, and in the Agent panel the line naming a subagent's boss and its boss's prompts labelled so; the work box open while the subagent runs (the owner's choice); tried in the window offline with a stand-in.
3. Speaking to a subagent again, the owner's "reissuing directives": a second tool that sends one of the boss's subagents a new prompt and waits for its reply. Built: `message_subagent` (`src/tools/message-subagent.ts`) and `RunContext.message`; refused for a subagent that is not there, another boss's, or busy; `prompt_submitted.run` ties each of a subagent's prompts to its boss's call, and each card shows the work of its own prompt; tried in the terminal and the window with a stand-in.
4. A live check: Anthropic as the boss, the local endpoint for its subagents, briefed with its cost first. Done ([the note](research/2026-11-18-subagents-live-check.md)): a free rehearsal with the local endpoint as the boss too, then Anthropic as the boss, about 3.1 cents; all seven checks held on both, the two subagents working at the same time and the one spoken to again answering from its history.

**Milestone 12, the SDK swap, is complete: every increment is built or ran, and the owner closed it on 2026-11-19.** It was designed on 2026-11-18 ([ADR-0040](adr/0040-a-second-anthropic-adapter-on-the-official-sdk-behind-the-same-port.md)), as [ADR-0003](adr/0003-raw-http-before-sdk.md) planned it: a second Anthropic adapter on `@anthropic-ai/sdk`, behind the same `Provider` port, checked by the same contract suite; increments 1 and 2 are built, 3 ran, 4, the review, made the SDK Anthropic's only client ([ADR-0041](adr/0041-anthropic-is-reached-through-the-official-sdk-alone.md)), and 5, the follow-up the review asked for, is built ([ADR-0042](adr/0042-the-harness-sets-every-request-header-so-the-log-shows-them-all.md)).

- **The owner's:** the SDK a run-time dependency of `src/`, imported only by `src/providers/anthropic-sdk/`; a provider of its own, `anthropic-sdk`, beside `anthropic`, switched on by a setting and offered in the model picker; the hand-written client the default, and what becomes of the two decided after the review.
- **Mine:** the two adapters share the request body (`toMessagesRequest`) and the mapping of events; the SDK sends through the harness's observing `fetch`, made for each call; its retries and its timeout off, the key and base URL passed explicitly; its errors mapped to `ApiError` and `NetworkError`; the model list read through it too; installing it asked for first.

Its increments, each with a brief of its own:

1. The adapter: the dependency, `src/providers/anthropic-sdk/`, the error mapping, the model list, and its row in the contract suite, tested from the recorded replies. Built: `AnthropicSdkProvider` on `@anthropic-ai/sdk` 1.5.0 and the shared `observedFetch`; the contract suite holds for it, two of its checks made to say what they mean for every adapter; not yet wired in.
2. Choosing it: the provider `anthropic-sdk` set up by a setting and offered in the model picker; tried in the window offline. Built: `ANTHROPIC_SDK=on` offers it after `anthropic` with the same settings; `ANTHROPIC_CUSTOM_HEADERS`, which the SDK reads by itself, is refused while it is on; tried in the window against a stand-in.
3. A live comparison: the same requests through both adapters, a text reply, a tool call and reasoning, comparing the bytes sent and the events produced; briefed with its cost first. Ran: `scripts/sdk-compare.ts`, about 2.4 cents; identical bodies, the same events from either parser on either's bytes, only the headers different ([the note](research/2026-11-19-sdk-comparison.md)).
4. The review: what the port could not express, what differed, and the owner's choice for the two. Decided in [ADR-0041](adr/0041-anthropic-is-reached-through-the-official-sdk-alone.md), against the recommendation to keep both: the SDK is Anthropic's only client, named `anthropic`. Two steps: the switch, built (the SDK adapter is the provider `anthropic`, `ANTHROPIC_SDK` refused, the review written up in `research/2026-11-19-sdk-review.html`); then the removal, built: the hand-written client, its tests and the comparison scripts deleted, the SDK adapter moved to `src/providers/anthropic/provider.ts`, `ANTHROPIC_VERSION` moved to `wire.ts` with a test that the SDK sends the same, the three probes that sent through our client moved to the SDK.
5. The log's headers (ADR-0041, decision 5): the headers the runtime's `fetch` adds beneath every request, which the comparison found the log never showed. Decided in [ADR-0042](adr/0042-the-harness-sets-every-request-header-so-the-log-shows-them-all.md): the harness sets them itself, and the OpenAI-compatible endpoint names the program. Built: `sentHeaders` (`src/providers/sent-headers.ts`), called by both senders before they report and send; `transparentty/<version>` and the type asked for sent to the OpenAI-compatible endpoint; a contract check for each adapter; `scripts/check-sent-headers.ts`, which sets each request's head on a loopback socket against the log, the four the same.

**A1, the agent at work, is complete.** Its design discussion was held on 2026-11-19 ([ADR-0043](adr/0043-the-agent-works-until-the-task-is-done-and-added-text-is-a-prompt-file.md)), and its five increments are built. It is complete: the owner closed it on 2026-11-20, with seven others, in the words "Close all eight". The owner said the agent finishes too fast and hands back a poor result. Their three solitaire runs of 2026-11-18, read from the log in [`research/2026-11-19-why-the-agent-stops-early.html`](../research/2026-11-19-why-the-agent-stops-early.html), ran no check of any kind, and the one on Opus 5.5 was cut off at the limit of 10 rounds with four edits not run. It is lettered, as an inserted milestone, so 13 to 16 keep their numbers.

- **The owner's:** no round limit by default, Stop the bound and `TRANSPARENTTY_MAX_ROUNDS` a cap to choose; any text the harness adds is a prompt file in the user's prompts folder, and every send of it an event naming the file and carrying the text; both models served equally, a smaller model's fuller prompt named by a profile and never picked by the harness from the model's name; no bench, the owner's tries in the window judging each step.
- **Mine:** the stock prompt's working habit (understand first, plan work of several steps, finish the whole task, check by running something, fix and check again, say what was checked); the output limit from the model's list; a reply cut off by it answered with the stock `output-limit` prompt up to 3 times; a working plan as a tool that runs without asking, its list read from the log; relief for a context that fills during a turn left to a design discussion of its own, held on 2026-11-19 as A2 below.

Its increments, each with a brief of its own:

1. No round limit by default: the cap opt-in and as before when set. Built: `DEFAULT_MAX_ROUNDS` removed; a cap that is set recorded as `maxRounds` on `tools_available`; no round count on the page, by the owner's choice.
2. The stock system prompt rewritten, reaching the owner's own copy through Reset in the Prompts panel; the brief gives a fuller draft for the local model, which the owner adds as a prompt and names in a profile. Built: `STOCK_TEMPLATE` as drafted (how to work, check your work, asking, when you are done); `local.md` written into the owner's prompts folder at their word; the old text kept for three probes as `RECORDED_TEMPLATE`; a test that every tool the prompt names is offered.
3. Going on after the output limit: `ListedModel.outputLimit` from Anthropic's `max_tokens`, the setting kept where a model lists none; the stock `output-limit.md`, its event, and a call the limit cut off not run. Built as one step, by the owner's choice: the listed limit asked for (fitting it to the window left to context relief, after a look at opencode and Claude Code); `output-limit.md` sent as `harness_message_sent` at most 3 times a turn, held in the history as the harness's message; a terminal line; on the page a note under the round, and the desk and History panel naming the harness.
4. A working plan, the harness: a tool taking the whole list, each item pending, in progress or done, offered to agents. Built: `update_plan` with four states (`dropped` added at the owner's word), counted as only reading, the plan read from the log; its line of counts as the result; the stock prompt and the owner's `local.md` pointing to it.
5. A working plan, the page: the list in the Agent panel, briefed with mockups first. Built, both answers the recommended ones: the newest plan in a strip above the prompt box, folded to its line once every item is done or dropped and the agent is idle; each `update_plan` card showing its first plan whole, then what each later call changed; the plan read from core's history by `gui/src/plan.ts`, a refused call changing nothing; the plan's shape moved to `src/core/plan.ts`.

**A2, room to keep working, has its seven increments built, the sixth a live check on the owner's server, and it is complete: the owner closed it on 2026-11-20, with seven others, in the words "Close all eight".** Its design discussion was held on 2026-11-19 ([ADR-0044](adr/0044-when-the-context-nears-the-window-the-harness-summarizes-the-turn-so-far.md)), as step 6 of A1's plan. With no round limit, a turn can run until its context reaches the model's window. The local model fills first, and its server lists no window. Today a context past the window ends the turn: Anthropic refuses the request, or cuts the reply with a stop reason the harness reads as `other`. The local server might refuse, or drop the middle unseen; in increment 1's try it refused. opencode compacts by itself before any model call that passes a ceiling, and again after a refusal for length. It is lettered, as an inserted milestone, so 13 to 16 keep their numbers.

- **The owner's, each the recommended option:**
  - relief is a summary of the turn so far, the task's prompt and the newest round kept whole;
  - it takes effect at once and the turn goes on, shown on the desk, with Edit and Undo between turns;
  - a window that no list gives is set on the page, in the Usage panel, kept across sessions, and each change is an event. Replaced in increment 2, once the owner's server was found to give its window in its list: read again before each request, and no field for now.
- **Mine:**
  - opencode's ceiling, the window less the larger of 15% and 16,000 tokens, checked between rounds;
  - relief once more after a refusal for length or a cut at the window, each recorded as its own kind;
  - the summary's prompt a new file, `relief.md`;
  - the summary written by the conversation's own model;
  - relief recorded like ADR-0032's summaries, the history append-only, the harness alone changing the context during a turn;
  - pins kept whole;
  - every agent covered;
  - the output limit not fitted to the room left.

Its increments, each with a brief of its own:

1. The window reached, recorded: a stop kind for `model_context_window_exceeded` and a failure kind for a refusal for length. The terminal and the page say so, and the turn still ends. Built, both answers the recommended ones:
   - the stop kind `window`, and `ApiError.window` set by each adapter: Anthropic's for "prompt is too long", in the shape opencode's tests use, since none of Anthropic's answers is recorded; the OpenAI-compatible adapter's for the code `context_length_exceeded`;
   - the terminal's and the page's lines;
   - the owner's server tried once: it refused, inside a stream that had begun, and named its window, 8,448 tokens for the model the endpoint is set up with.
2. The window set on the page: the Usage panel's field, kept in the user's settings, each change an event, and read by core where a list gives none. Briefed with the mockup drawn in A2's brief. Built otherwise, both answers the recommended ones, after the owner said their server's window "is highly variable" and the server turned out to list it:
   - a loaded model's `context_length` kept as `inputLimit`, and `native_context_length` as `nativeLimit`, shown on the Usage panel's hover;
   - a provider whose windows change (`windowsChange`, the OpenAI-compatible one) has its list read again before each request, recorded as `models_asked` with `request` under the prompt;
   - such a read not shown as asking, a failed one keeping the list, and the terminal quiet for one that answers;
   - no field for now.
3. A live probe on Anthropic, with its cost given first:
   - whether the request after relief is accepted with the newest round kept and without its reasoning;
   - whether the summary call reads from the cache;
   - whether an output limit past the window brings a cut rather than a refusal.
     Ran on 2026-11-19 ([the note](research/2026-11-19-relief-probe.md)), about 30 cents, the cut included at the owner's choice:
   - a kept round without its reasoning was accepted;
   - one kept whole was refused, because the owner's account runs the history check;
   - the summary call read everything before it from the cache;
   - a summary that also covered the kept round confused the model, so `relief.md` will keep to what the summary replaces;
   - Anthropic's real refusal recorded;
   - an output limit past the window not refused, though no cut was seen.
4. Relief in core: the ceiling, `relief.md`, the summary call and its events, the summary sent in place of the rounds, and one try again after a refusal or a cut. Proven offline against a stand-in. Built as one step, by the owner's choice; the ceiling capped at half the window, the output limit fitted to the room left, and `relief.md` as drafted, each recommended:
   - `src/core/relief.ts`;
   - the measure before each request, and `relieve`'s summary call with its events `relief_started`, `relief_applied` and `relief_failed`;
   - the relief in force in the summaries fold, sent after the turn's prompt with the newest round kept;
   - relief once after a refusal for length, not after a cut;
   - `fittedFrom` on `model_call_started`;
   - the local adapter fixed to send a text after a tool's results, and to set a user's texts apart.
5. Relief on the page: the note under the round, and the desk's summary named as the harness's, with Edit and Undo between turns. Built as one step, by the owner's choice; the note under the round and Undo as drawn, each recommended:
   - `edit_relief` and `undo_relief`, recorded as `relief_edited` and `relief_undone`, an edit a new version with its own id;
   - the note under the round whose results set relief off, and the status line writing a summary;
   - the desk's selection told the relief, and its Summaries part listing it with Edit and Undo;
   - the Usage panel counting reliefs with the summaries.
6. A live check: the local model on a task long enough to need relief, its window set small on the page. Ran on 2026-11-19 ([the note](research/2026-11-19-relief-live-check.md)), on the owner's `unsloth/Qwen3.8-27B-GGUF` with the window its server loaded, 164,096, since the page's field had gone with increment 2: relief came once, after 15 of 20 files; the real model's summary kept every key and the running sum; the answer was right; all five hopes held.
7. Relief at a turn's first request, the gap increment 5 found: a summary of everything before a new prompt, put ahead of it, with a prompt text of its own, so a conversation already past its ceiling when a prompt arrives is relieved before it is sent. Added at the owner's word, after the check. Built, both answers the recommended ones:
   - `relief-start.md` as drafted;
   - `relieve`'s second shape, the summary ahead of the new prompt in one message, and `shape` on `relief_started`;
   - the list read again after a refusal, before relief looks for the window;
   - the note at the top of the turn, and the desk's "at the start of the turn".

**G4, replies drawn as Markdown, is complete: its three increments are built, and the owner closed it on 2026-11-20.** Its design discussion was held the same day ([ADR-0045](adr/0045-a-reply-is-drawn-as-markdown-by-elements-of-ours-and-never-becomes-markup.md)). The owner asked that the Agent panel draw a reply as Markdown, so that the models can answer in it; until then a reply was one paragraph as typed. It answers the question ADR-0010 left open: a reply's text never becomes markup. It is lettered as a GUI milestone, so 13 to 16 keep their numbers.

- **The owner's:** `marked`, its parser only, drawn by our code; a link opening in the system browser, its address always shown; no "As typed" switch; replies first, reasoning and summaries later.
- **Mine:** a tree of our own between the parser and the page; HTML and anything unknown shown as typed; nothing opened or fetched in increment 1; GitHub's Markdown with a single line break kept; a reply's headings set below the page's own; the version pinned at 18.1.3, the newest more than two weeks old.

Its increments:

1. Replies drawn as Markdown: the dependency, `gui/src/markdown.ts` reading the parser's tokens into `Block` and `Inline`, tested without a browser, and `gui/src/markdown-view.tsx` drawing them, styled through the page's tokens. Links and pictures are their words and their address, and nothing opens. Built:
   - headings, paragraphs, lists from where they start, tasks, code with its language, tables with their alignment, quotes and rules;
   - strong, emphasis, struck text, code in a line, and a kept line break;
   - tried in the page against a stand-in whose reply held every kind, HTML with a handler among them: it drew as text, and the page held no link.
2. Links that open, and a Copy button on code. Built as one step, each answer the recommended one:
   - the agent opens a link, not the window: `open_link`, carried out with `xdg-open` and no shell as a file is shown (ADR-0033), recorded as `link_open_asked`, then `link_opened` or `link_not_opened`;
   - `webAddress` in `src/core/link.ts`, the one rule for which addresses open, used by the page and checked again by the agent;
   - a click opens at once, the address beside the words and in the tooltip; a note under the reply when nothing could open it;
   - a bar on every code block with its language and Copy;
   - tried in the page against a stand-in `xdg-open`: the address handed over as one argument, the page not moving, both outcomes recorded, the note shown, and the block's exact text copied.
3. Reasoning and summaries drawn the same way. Built, the owner choosing three of four; a subagent's prompt and its reply in its boss's card left raw:
   - `ModelText` in `gui/src/model-text.tsx`, the Markdown view with its links opened through the agent, for a reply, reasoning and the summaries;
   - reasoning at its own small size, a heading a bold line there, still held to fifteen lines;
   - the summary under a round, and the summaries in force on the desk, where Edit still opens the text as typed;
   - `plainLines`, a text's words without marks, for an agent's line in the Session panel and a subagent's work lines;
   - tried in the page against a stand-in whose reasoning and reply held Markdown: both drawn, the Session panel's line plain, and an accepted desk summary drawn. A relief's note uses the same view and was not tried.

**Rules in a profile were planned on 2026-11-20** ([ADR-0046](adr/0046-a-profile-carries-a-rule-for-each-tool-that-asks.md)). The owner asked for a Rules section in the Profiles panel: each tool that asks, with a drop-down, so that an agent running with that profile never asks about it. Not lettered as a milestone; the owner places it.

- **The owner's:** set from the page, reversing ADR-0026's decision 2 for profiles; allow rules only for an agent the user starts, a subagent keeping only the deny rules; Ask each time, Always allow, Always deny; a rule as wide as its tool.
- **Mine:** `"rules": {"write_file": "allow"}` in the profile file, checked strictly; the rules recorded on `agent_set`; a decision named by the profile and the tool, such as `coder:write_file`; deny rules first whatever their source, then the file's allow rules, the profile's and the run's.
- **Since 2026-11-25, at the owner's asking:** a subagent works under its boss's profile rules in full, and the profile its boss names for it adds only its deny rules (`agentRules` in `src/core/rules.ts`; ADR-0046, a dated note). It may do without asking what its boss may, never more.

Its increments:

1. A profile's rules in the harness: the field and its check, recorded on `agent_set`, and the turn deciding each agent's calls with its profile's rules joined to the file's and the run's, a subagent started by `delegate` keeping only the deny rules. Tried with a hand-written profile file against a stand-in.
2. The page: the Rules section in the Profiles panel with a drop-down per tool that asks, saved by `save_agent`, which carries the rules; a project's profile showing them read-only; the Rules panel listing a running agent's profile rules with their source.

From then on each numbered milestone adds its panel or its part of one: the history panel with Milestone 3, tool calls and permission prompts with Milestones 5 to 7, session history with Milestone 8, and a panel of the agents you keep with Milestone 9 (see "Direction: agents you keep" below). The desktop window is G2, planned above; themes are a later G milestone and come last. On 2026-11-12, closing C1, the owner asked for a pass over the interface's look later, "making everything pretty"; it is not placed among these yet.

## Direction after the landscape check

A [landscape check](research/2026-11-11-agent-harness-landscape.md) from 2026-11-11 compared six candidate features with what current harnesses ship; the notes behind it are in the folder beside it. It did not change the order of the roadmap. What follows was agreed with the owner the same day. These are goals, not designs: each one is designed and confirmed in the milestone that builds it. "Open" means not found in any vendor product in one research pass, not that it does not exist.

**Where the project aims to differ.** Every row reads from the event log, which is why the log is built first.

| Goal                        | What the user can do                                                                                                                                                                                                                                                       | Depends on                                                                                                                  |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Full control of the context | See every item that will be sent, exactly as sent and with its size; evict, restore, pin, edit or trim any single item; see the next request and an estimate of what the change costs in cache misses before applying it; edit a compaction summary before it takes effect | The split between stored history and sent context below, from Milestone 3; tool results (Milestone 5); Milestones 10 and 11 |
| Fork, replay, compare       | Start again from any past event with another model or a different permission decision, and compare the runs by tokens, cost and time                                                                                                                                       | A log that stores the input and output of every external call; sessions (Milestone 8)                                       |
| Edit and resend             | From the inspector, change one raw request and send it again without touching the conversation                                                                                                                                                                             | A log that keeps each request as sent; the inspector panel (G1)                                                             |
| Auditable permissions       | See which rule produced each decision, and try a proposed rule against past sessions before adopting it                                                                                                                                                                    | Rules with ids (Milestone 7); sessions (Milestone 8)                                                                        |
| Named scopes                | Work in a named scope that joins a directory, a tool set, permission rules and instructions; the active scope is always shown, and widening it is an explicit request                                                                                                      | Milestones 7 and 9                                                                                                          |

The first four have open parts. Named scopes recombine parts that exist elsewhere, and are this project's answer to using a coding agent for everything on a machine.

**Full control of the context is the headline.** The owner named it on 2026-11-11, after the third increment of G1, as the main thing the project differs by: a dedicated panel in which the user sees what is in the model's context and changes it. It was a smaller goal in this list before ("editable context": evict or pin one item, late). It does not change the order of the roadmap. It changes what two milestones must deliver, and it is built in layers:

| Layer              | What the user can do                                                                   | Arrives with          |
| ------------------ | -------------------------------------------------------------------------------------- | --------------------- |
| See                | Every item of the request as it was sent, with its size, read-only                     | G1, the context panel |
| Remove and restore | Evict an item from what is sent, and bring it back                                     | C1, after Milestone 3 |
| Edit and trim      | Change an item's text, a tool result's included, between turns                         | C3, after Milestone 5 |
| Preview            | See the next request and the estimated cache cost of pending changes before they apply | Milestone 10          |
| Pin                | Mark items that compaction and clearing must leave alone; edit a summary first         | Milestone 11          |

**Design rules that follow.**

- **The event log is complete enough to rebuild and resend a request**, not only to display it.
- **Stored history and sent context are two things, from the first turn of Milestone 3.** The step from one to the other is a function of its own from then on, although it removes nothing until C1. History stays append-only. Evicting, restoring, pinning or editing an item is a recorded event, and what is sent is computed from the history and those events together. So every change can be undone, a past request can be rebuilt, and the log shows what the user did to the model's view. Milestone 3 may not take the shortcut of sending the history as it is.
- **Nothing reaches the model before the user has seen what will be sent.** A change to the context is recorded at once, as an event, and shapes the next request; until that request is made it costs nothing and can be undone. The panel shows what the next request will hold, and warns before a change that costs more than the item itself ([ADR-0018](adr/0018-a-removal-is-an-event-and-its-cost-is-shown-before-it-is-made.md)). This rule first read "a change is pending until the user applies it"; the pending state is now in the log and not in one browser tab.
- **The context panel shows what was sent, not a reconstruction.** It reads the request from the event log. Sizes per item are estimates unless the provider counts them; the panel says which it shows. Anthropic counts a whole request only, never one item (its documentation, read on 2026-11-11), so the panel gives each item's size in characters and the provider's count for the request.
- **The desk's piles are the first of more.** Today there are three, for what the user said, the model's reasoning and its replies. The owner wants the desk to grow the kinds another harness shows for its context, a system prompt, the tools' definitions, MCP tools and skills, as each comes to exist here, and to show free space: how much room is left in the model's window (2026-11-12, ADR-0020). Free space needs the window's size, which the program does not hold, and sizes in tokens, which the provider gives only for a whole request.
- **Control of the context has limits, and the panel shows each one where it applies:**
  - A thinking block is signed by the provider. It can be dropped but not edited. On current Anthropic models the signature is also tied to everything before the block, so removing or editing an earlier item makes every later thinking block invalid: the reasoning from that item onward is lost, and on newer accounts a request that still carries those blocks is refused (the provider's documentation, read on 2026-11-11 and again on 2026-11-12; ADR-0013 and ADR-0018 have the detail). The harness leaves such blocks out itself, working out which they are from what each call recorded as sent. Tested by us on 2026-11-11: a history that is only added to, replayed with its thinking block, is accepted. Tested on 2026-11-12: with an earlier turn removed and a later thinking block replayed, the request is refused on the owner's account with nothing set, and accepted once that block is left out ([`research/2026-11-12-edited-history-probe.md`](research/2026-11-12-edited-history-probe.md)). Tested on 2026-11-14: an edited prompt, reply text or tool result costs exactly the reasoning written after it, and a request with that reasoning left out is accepted ([`research/2026-11-14-edits-probe.md`](research/2026-11-14-edits-probe.md)). Not yet tested: a thinking block removed from the middle.
  - A tool call and its result are a pair, and the provider rejects one without the other. Throwing one away takes the other with it (ADR-0023); a result is cut down by editing its text, which keeps the pair whole (ADR-0024).
  - Editing the model's own words changes what it believes it said. It is allowed, and an edited item stays marked as edited.
  - Every change costs cache from the changed item onward, because caching is a prefix match.
- **Permission rules are deterministic and each has an id.** A classifier or a second model is not the default approver, because it leaves no rule to name.
- **An editable compaction summary needs our own summarizer.** Provider-side summaries cannot be edited: Anthropic's is signed and OpenAI's is encrypted.
- **The cache cost of a context change is an estimate.** The harness can compute it because caching is a prefix match, but the real cost is known only after the request.
- **The local server is a security boundary.** A web page in the user's browser can reach a server on loopback, so the server starts only when asked, checks a token before the first message, and validates Origin and Host on every connection.

**Expected of any harness, so built but not counted as a difference:** file undo, conversation forking, a context meter and a read-only request inspector.

**Not goals.**

- One GUI attached to agents on several machines. It ships widely, and it is the feature where a mistake is a security hole.
- The posture of always-on personal agents: a daemon, runs started by inbound messages or schedules, the whole user account in scope, and actions authorized in advance.

## Direction after a look at a flow map

On 2026-11-12 the owner showed a screenshot of the "Agent Radar" tab in GitHub Copilot's desktop app and asked what could be taken from it. The tab answers one question: where is my data going right now? It has a strip of counts (agents working, waiting on the user, sub-agents, background shells, sessions), a graph from the user through the app and the session to the destinations (models, and tools and services), a feed with one row per thing that left the agent, and a box of token counts per model.

What follows was shown to the owner the same day and recorded at their request. These are goals, not designs: each one is designed and confirmed in the milestone that builds it, and none changes the order of the roadmap. Everything said about the radar is read from one still picture. Nobody here has used it.

**What is taken.** Each row is a fold over the event log, like every panel's view model. None needs a record of its own.

| Idea             | What the user sees                                                                                           | Read from                                                                | Arrives with (proposed, not agreed)                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Status strip     | Whether the agent is working, waiting on the user, or idle                                                   | A model call with no outcome under it; later, an open permission prompt  | Idle, Working, Retrying and Stopping are built, with cancellation and retry (Milestone 3, increments 5 and 6); "waiting" with Milestone 7 |
| Tokens per model | Tokens in and out and the number of calls, per model, in total and for a recent stretch                      | The usage on `reply_completed` and the model named when the reply starts | Not placed; small                                                                                                                         |
| Destinations     | Each thing that left the agent names where it went, with one line in words where the Events panel shows JSON | The host in the URL of `wire_request_sent`; later, tool calls            | Milestone 3, increment 3 or 4                                                                                                             |
| The flow map     | A graph: the user, the agent, the destinations, and a line for what passed between them                      | Links between events, and more than one destination                      | After Milestone 5 or 6, as a G milestone of its own                                                                                       |

The status strip also answers a question that was open with the owner: what should show that the agent has stopped.

**Design rules that follow.**

- **Links are designed with the tree in mind.** Increment 4 of Milestone 3 made each reply and each request name the prompt it serves, through a `model_call_started` event (ADR-0014). The aim was to do so in a way that lets a tree be read from the log (prompt, selection, request, reply), so that tool calls and sub-agents can hang off the same structure later. The envelope already has the field for it, `parent`.
- **A line in the map opens the exact bytes.** The radar shows a summary of a command. Here a line leads to the request as sent, in the inspector, and to what went to the model, in the context panel. This is where the map would differ.
- **A destination that is worked out is labelled as a guess.** A shell command can reach anywhere. The radar's "SSH hosts" appears to be read from the text of the command (a guess of ours, from the picture). Only a destination the harness itself connected to is known.
- **Movement stands for an event.** A dot moves along a line only if it is one real event from the log. There is no animation otherwise.
- **No graph before there is something to draw.** With one agent and one provider the map is one line. It waits for tools.

**Not taken.** Several apps, sessions or machines in one view: that is the first of the non-goals above.

On 2026-11-17 the owner came back to the radar, this time for its feed of calls; see the next section.

## Direction: the page by levels

On 2026-11-17 the owner opened a redesign: "I feel like we're mixing areas here." They pointed at the Agent Radar canvas extension for GitHub Copilot and its list of every command each agent called. In their view the session is the top level, with a status view of what its agents are doing and a history of their tool calls, while "Rules, Profiles, Prompts, Tools...these feel like they don't belong at the same level as the 'conversation'".

The radar, read from its source this time (`extensions/agent-radar` in `github/awesome-copilot`), is one page: a map, a card per agent with one line saying what it is doing, and a "Data flow feed", one timeline for every agent, newest first, with the columns When, Agent, Destination, Tool and Command, and rows that cannot be clicked.

**Three levels.** What I proposed, with a sketch; the owner chose to start with the feed and has not yet confirmed the rest.

| Level            | Panels                                     | Why                                                                                                         |
| ---------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Shared           | Profiles, Prompts, Rules, Tools            | None depends on the session: the project's files and yours, the rules file, the tools this run offers       |
| The session      | A status list of its agents, Calls, Events | Only one session is live at a time, so a view across sessions would show one live session anyway            |
| The agent chosen | Agent, Context, Inspector, History         | They follow the agent chosen in the Session panel, like Visual Studio's Properties window and the selection |

Shown by enclosure: the session strip and everything under it as one frame, the shared panels on a rail outside it, opening beside the frame. A pinned "Project" tab at the start of the strip was the other option, set aside because it puts the shared panels beside the sessions as their sibling.

**The order, proposed:**

1. **Calls, built.** A panel at the session level: every tool call of every agent in the session, a row each, newest first, read from the log alone (`gui/src/call-feed.ts`). It is named Calls because History is taken. Beyond the radar's feed it says who decided each call (a rule by its id, you, nobody, or that a tool that only reads was not asked) and how it ended and how long it ran. A row could not be clicked at first, by the owner's choice; since the owner asked for it after the third step, a click chooses the row's agent, brings the Agent panel forward, and outlines the call's card there until something else is chosen.
2. **A status line per agent, built.** In the Session panel's rows, like the radar's cards: the most urgent of waiting for you, stopping, waiting to try again, running a tool, writing a reply, rationing or summarizing; when idle, the last reply's first line or how it ended (`gui/src/agent-status.ts`). Rationing and summary calls count in the line only; the bar's word and Stop do not count them yet.
3. **The shared rail, built** ([ADR-0035](adr/0035-the-page-is-read-in-levels-and-shared-panels-sit-on-a-rail-outside-the-session.md)). Profiles, Prompts, Rules and Tools left the docking area for a rail at the window's left edge, outside the session's frame, one open at a time in a sheet that pushes the frame aside. What they show is the folder of the session in front, and yours: the sheet's heading names the folder. Which sheet is open and its width are kept in the window's storage, so a change of session keeps them. Their counts say "in this session" until Calls has filters.
4. **A tidier Session panel, built.** At the owner's ask: an agent's row keeps its name, number, status line and model, its prompts and tokens on hover; the session's totals line and the note about Events are gone; New agent folds, starting open; This session is a menu button like the bar's Panels (`gui/src/menu-button.tsx`).
5. **A Usage panel, designed ([ADR-0036](adr/0036-the-usage-panel-sums-the-log-per-agent-against-the-models-listed-limit.md)); its increment 1, the limit in core, and 2, the panel, built.** A panel at the session level, beside Calls and Events: a row per agent and the session's sum last, with the context window's use (the newest request's input as the provider counted it, against the limit the model list gives), requests, tokens in and out, cache read and written, and rationing and summaries; a click on a row chooses that agent. The limit is `max_input_tokens` in Anthropic's model list, which the program drops today; the local server's list gives none. Its increments: the limit kept in core, with an ADR; the panel; later, the chosen agent's gauge beside the prompt box.

## Model options: effort per agent

On 2026-11-18 the owner asked where model options such as effort come from. Anthropic's model list says which effort levels each model takes; a request names one as `output_config.effort`; the program sent none. Recorded in [ADR-0037](adr/0037-each-agent-works-at-an-effort-level-its-models-list-gives.md): every agent of a model whose list gives levels works at one, `high` unless chosen, changeable between turns.

1. **The harness, built:** the levels kept from the list (`ListedModel.efforts`), `effort` on `start` and `fork`, `set_effort` and the `effort_set` event, the level on every request (`effortFor`, `model_call_started.effort`, `output_config`).
2. **The page, built:** the picker in New agent, in a split's choices and on the desk, only the levels the model's list gives (`gui/src/effort-picker.tsx`, `levelsOf`); the desk's note on what a change costs was removed after the live check.
3. **A live check, run** on 2026-11-18 (`scripts/probe-effort.ts`, [the note](research/2026-11-18-effort-probe.md)): the API takes the level beside the program's markers, and a change from `high` to `low` lost nothing from the cache, against the documentation; the desk's note on the cost of a change was removed.

## The Agent panel's calls, and questions to the user

On 2026-11-18 the owner found that a `write_file` card printed its whole input, the file's every line, and filled the Agent panel; they asked for one line with a moving highlight while the call works, and for a way for the model to ask them a question with choices and a field for their own answer. The brief's answers are in the handoff notes; the question tool is [ADR-0038](adr/0038-the-model-asks-the-user-through-a-tool-whose-run-waits-for-the-answers.md).

1. **Compact cards, built:** a call's head is one line, its tool, its path or command (`whatOf` in `gui/src/calls.ts`: the call's target, or a path read from the input while it arrives) and its state, which a highlight sweeps while the input is written or the tool runs; the input is not drawn on the card, only in the Inspector and the Context panel; a result past three lines is folded under its count of lines.
2. **A question tool, in the harness, built:** `ask_user` (`src/tools/ask-user.ts`), one to five questions of two to four options each, the user's own words always one more pick; its run waits through `RunContext.ask`, which the turn gives every run: `question_asked` under the run, then `question_answered` from the command `answer`, every answer of a call at once, checked by `problemOfAnswers` (`src/core/question.ts`). A turn's calls put their questions one after another; a stop ends the wait and the run is cancelled; a run with no window records that nobody answered, and the model reads that it should ask in its reply. Offered to the model with its page, below.
3. **Its page, built:** the questions above the prompt box (`QuestionsBox`, `gui/src/questions-box.tsx`), one after another with Back, a click picking and Next moving on, then the answers listed and sent together; the picks held in the page until sent (`gui/src/questions.ts`); the call's card keeping the questions and the answers; the agent waiting, in the bar, its Calls row and its status line, while its questions wait. `ask_user` is in `createTools`.
4. **A short live check, done** ([the note](research/2026-11-18-questions-probe.md)): told to ask, the model called `ask_user` with an input that fit, read the answers, and asked in its reply when nobody could answer; told only that a choice was undecided, it looked at the folder first and asked nothing yet.

## Direction: a boss and its workers

On 2026-11-12, after C1 closed, the owner wrote an idea into [`investigate.md`](investigate.md) and asked for it to be considered: orchestration, in a "Managed Session or whatever we want to call it". In their words: "The main chat is a discussion with a specific agent that is designated as the 'boss'." "The boss can spawn additional agents under a different 'provider'." "it's responsible for keeping those agents on task, compiling their results, reissuing directives etc." Their example is Anthropic as the boss and the local OpenAI-compatible endpoint for the agents it starts.

_Planned on 2026-11-18 as O1 ([ADR-0039](adr/0039-a-boss-starts-a-subagent-with-a-tool-call-and-reads-its-last-reply.md)): the boss names a profile for each subagent, a subagent sees only its task and has every tool, and speaking to it again is the milestone's third increment. What follows is the direction as it was recorded._

This is a direction, not a plan. Nothing of it is built, it has no milestone, and the order of the roadmap is unchanged. _Since 2026-11-16 subagents have a milestone, O1, after G3, at the owner's ask: "conversations that can be children of other conversations", an agent that may delegate a task to subagents whose work shows under it ([ADR-0034](adr/0034-each-session-has-its-own-folder-and-its-agents-start-from-the-session-panel.md), decision 6)._ The owner asked for it to be recorded and has not decided any of the proposals below.

**What it is.** A model can only write text and ask for tools, so a boss starts a worker by a tool call. The harness runs the worker's conversation and returns its last answer as the result of that tool. The roadmap has this already, as subagents, in its last group. The owner's description asks for more in one respect: a worker is not one brief in and one report out. It stays, with its own history, and the boss can speak to it again. So a worker is a conversation with an identity, and one log holds several conversations.

**Why it fits.**

- The guiding principle. A sub-agent's conversation is among the things the harness does on its own initiative, and all of those must be visible. The boss sees only a worker's report; the user would see everything each worker was sent and everything it wrote.
- The non-goals are untouched. It is one session, started by the user, in one harness. Several sessions or machines in one view stay out.
- The owner's setup. A billed model that directs workers on a local, unbilled one is a use for the endpoint that was probed on 2026-11-12.

**What it stands on.** The `Provider` port, with the reasoning policy each adapter picks (ADR-0019). The tree in the log, where ADR-0014 already names "what a sub-agent's first call names as its parent" as a thing to decide. Cancellation, retry and the limit on silence, which are per turn and which a worker's turn needs as much as the user's. The desk, which is worked out from one history and so can be shown per agent.

**What it needs first.**

1. The second provider (Milestone 4). Today `main.ts` wires one provider and the configuration requires Anthropic's key. Here a provider is chosen per agent, not per process.
2. Tools and the agent loop (Milestone 5). Starting a worker is a tool.
3. More than one conversation at a time in core. `createTurns` holds a single running turn, and the history is read as one line (ADR-0013). The fork needs the same change.
4. For workers that do more than write text: tools of their own, and with them an answer to who approves what a worker does (Milestones 6 and 7).

**Proposed, not decided.**

- Design the fork and this together. Both need a prompt to say which conversation it belongs to, and deciding that once is cheaper than deciding it for the fork and again here. _Decided in part on 2026-11-12 ([ADR-0021](adr/0021-a-prompt-names-its-conversation-and-a-fork-starts-one.md)): a prompt names its conversation, for a fork and for a worker alike, and only the fork is built. A worker as a conversation that starts from nothing, under the tool call that made it, is a sketch there and not a design._
- Let it shape Milestones 4 and 5 without building it: a provider per agent, and a tool call's parent chosen with workers in view. _Decided in part on 2026-11-13 ([ADR-0022](adr/0022-a-second-provider-chosen-per-conversation.md)): a conversation names its provider and model, built in Milestone 4._
- Pull subagents forward, to after tools and a first step of permissions. Sessions, caching and compaction are not needed for it.
- Start small: one worker at a time on the local model, with no tools of its own, and its conversation shown as a desk of its own. Then several at once, then tools for workers, then new directions to a worker that is still there.

**Not known.** Whether the local endpoint handles tool calls reliably, and whether it answers several requests at once or one after another. Neither was tried. In the probe its model spent a 600-token limit on reasoning before it answered, so a worker's limits need thought.

**Risks.**

- A boss that sends new directions can go round without end. It needs limits that are events, on workers and on rounds, and stopping the boss must stop its workers.
- The boss judges a worker by its report alone. It cannot keep a worker on task beyond what the report says; the user can see more than the boss does, and the page should make use of that.
- Two workers that change the same file, and a worker's action that needs permission while the user is looking at the boss.
- Size. It is a milestone or several, the largest thing on the roadmap.

## Direction: agents you keep

On 2026-11-13, between Milestones 4 and 5, the owner added a section to [`investigate.md`](investigate.md), "Agent Definitions", and asked for it to be considered and placed in the roadmap. In their words: "I would like to be able to define persistent 'Agents'." They would be kept in "a separate panel or list or some type of inventory of 'Agents' where we're able to create and manage existing Agents", each with "a description and purpose", and "each agent can have a separate agent-memory.md file somewhere on disk" that the agent adds to when it is given an assignment. Their example is an agent that answers questions about dogs. Its "incoming phone calls" stand for incoming text, the owner said, so nothing here touches the non-goals.

**Placed in Milestone 9, by the owner's choice on 2026-11-13.** A definition's purpose is one source of the system prompt, so definitions are built where the system prompt is put together. The memory file comes with them, and earlier only if something needs it first. Nothing of it is designed; Milestone 9's design discussion settles it. _Settled on 2026-11-15 in [ADR-0030](adr/0030-the-system-prompt-is-a-chosen-prompt-file-and-an-agent-names-one.md): an agent names a prompt, a provider and model, and a memory it adds to with a tool of its own; the owner designed the prompts folder it draws on._ Two other places were offered and not taken: a small lettered milestone before Milestone 5, which I recommended, and inside the direction "A boss and its workers".

Everything below is mine, from the discussion. The owner has neither agreed nor objected.

**What it is, in parts.**

- A name and a purpose. The purpose is a system prompt. `ModelRequest.system` exists and both adapters send it: Anthropic's as the top-level `system`, the OpenAI-compatible endpoint's as a first message with the role `system`. The Context panel's outline shows it. Nothing sets it today.
- A provider and a model. A conversation names these since Milestone 4. It could name an agent instead, and the agent names them.
- A memory, read in: a file whose text goes into the request of each new conversation with that agent.
- A memory, written by the agent: a tool call, so it needs Milestone 5. A tool that can only add to its own agent's file has a fixed reach; whether it needs Milestones 6 and 7 first is for the design to say.
- A panel that lists the agents, starts a conversation with one, and creates and edits them. Editing from the page has the local server write files, which the review of the server before tools must cover (see "Known weak spots to revisit").

**What transparency asks of it.** The definition as it was used is recorded when a conversation starts, as `providers_available` records each provider, so a later edit of the file does not change what the log says was sent. The purpose and the memory are piles of their own on the desk, which ADR-0020 expects. Every write to a memory is an event.

**Where it meets other plans.** A worker in "A boss and its workers" could be an agent started by its name; the owner's "You may be assigned further jobs to do" has that shape. If orchestration comes before Milestone 9, it may be what needs definitions or memory earlier. One precedent for the file: Claude Code keeps an agent as a Markdown file, with a header that names it, its tools and its model, and its system prompt as the body.

## The Context panel, redone as Monitor

On 2026-11-20 the owner asked for the Context panel to be redone from scratch, as it had grown too large to use.

- **First, a new Context panel** ([ADR-0047](adr/0047-the-context-panel-reckons-tokens-from-characters-at-the-newest-counts-rate.md)). It showed how much of the chosen agent's window the next request will use, as one bar and a row for each part. While a reply arrives it adds the reply up as it comes. No tokenizer runs: each part is its characters at the rate the newest provider count sets.
- **The same day it became Monitor** ([ADR-0048](adr/0048-the-monitor-panel-shows-every-agent-live.md)): a section for every agent of the session, a subagent under its boss. Each section has its context bar, which opens into the parts; its current turn's In, Out, Speed, Rounds and Time, moving while a reply arrives; and its 4 newest tool calls, with how long ago each was taken up.
- **The old panel** is kept as "Context-old", and its pieces move over as the owner chooses.
- **On 2026-11-22, a new Context panel** ([ADR-0053](adr/0053-the-context-panel-shows-each-parts-text-opened-from-the-monitors-chart.md)): a click on a piece of the Monitor's bar, or on one of its rows, opens it at that part. It shows the bar, the parts as a list, and the chosen part's text as the harness hands it over: the system prompt's parts with their lines numbered, each tool's JSON as the agent's newest request sent it, and the messages in the order sent, turn by turn, with a chip for each kind. The desk now counts the summaries sent in place of turns, and leaves out a tool a subagent is not offered.
- **On 2026-11-25, money from the Usage panel** ([ADR-0056](adr/0056-the-usage-panel-shows-money-each-agents-cost-and-the-accounts-month.md), a note on ADR-0048):
  - each agent's head line ends with what it has cost, a link to its row in Usage;
  - each turn has a sixth number, Cost;
  - a line above the sections appears only while the account is paused at a spend limit or a model is nearly out of a rate limit.

  The same day the panel learned to scroll, and to react to its own width: the whole name, the status on its own line when narrow, the numbers in rows of three or two, and the calls as one table.

## Settings, set from the page

On 2026-11-20 the owner asked for a Settings sheet behind a gear at the foot of the rail: every setting `.env` holds, set from the page, so that no one has to edit a `.env`. Decided the same day in [ADR-0049](adr/0049-settings-are-a-file-of-ours-set-from-the-page-with-the-environment-over-them.md).

- **The settings are kept in `~/.config/transparentty/settings.json`,** mode 600, written by the agent alone.
- **The `.env` file is retired.** The environment stays as an override for one run, over the file, and the page shows such a value locked.
- **All 18 settings are on the page.** A provider or a limit applies at once; the port, the token and the folders apply at the next start.
- **A key never goes back to the page or into the log:** the page sees "set · ends …a1b2", and the log "set" or "cleared".

Its increments, each with a brief of its own:

1. **The file under the environment.** The agent reads `settings.json` and puts the environment over it before `loadConfig`. Each setting knows where its value came from. A file that cannot be read stops the start with a message naming it.
2. **Starting without a provider.** The agent starts with none set up and offers none. A prompt is refused with a message that points to Settings, and the page says so where a prompt is typed.
3. **The Settings sheet, read only.** The gear at the rail's foot opens a sheet that lists all 18 settings in their four groups, each with its value and where it comes from, and the keys as "set · ends …". A mockup was shown in the brief.
4. **Saving.**
   - The fields can be edited, and Save sends the change.
   - The agent writes the file and appends `settings_saved`; a key saved is masked from then on.
   - A value from the environment can be kept in the file.
   - The port, the token and the folders are marked "applies at the next start".
5. **Applied live.** A saved provider or limit is built again at once, under a new `providers_available`. Each conversation's next call uses it; a conversation whose provider went away says so.
6. **`.env` retired.**
   - `.env.example` goes, and the start's messages name Settings.
   - The docs list the names for an override.
   - `CLAUDE.md`'s rule names `settings.json`.
   - `./update.fish reset` names it among what it deletes.

## Gemini, a third provider

On 2026-11-21 the owner asked for Google's models as a third provider, beside Anthropic and the OpenAI-compatible endpoint, which keeps its slot. A probe the same day ([its answers](research/2026-11-21-gemini-probe.md)) found that a tool round works through Google's Interactions API with nothing stored on Google's side. Decided the same day in [ADR-0052](adr/0052-gemini-is-a-third-provider-reached-through-the-interactions-api-with-nothing-stored.md).

- **The Interactions API, every request `store: false`,** the whole conversation sent each time.
- **Hand-written,** in `src/providers/gemini/`, sharing the SSE reader; no new dependency.
- **Reasoning goes back always,** a thought step with its signature.
- **The models offered are the list's, narrowed by a table of the adapter's,** which gives each model's levels of thinking.
- **Two settings,** `GEMINI_API_KEY` and `GEMINI_BASE_URL`, in a "Google Gemini" group of the Settings sheet.

Its increments, each with a brief of its own:

1. **The request.** `wire.ts` turns a `ModelRequest` into an Interactions body, step by step, `store: false` held by its type and a test. `UnsendableRequestError` and the reading of a call's input move to `src/providers/unsendable.ts`, shared with Anthropic's adapter.
   - **1b. The outline.** `outline.ts` reads the body back for the log and the desk. Split from 1 on 2026-11-21, when the body alone filled an increment.
2. **The stream.** `stream.ts` turns Interactions events into our `StreamEvent`s: steps into blocks, the status into a stop, the counts into usage, an `error` event into an `ApiError`. Tested on the probe's recording.
3. **The client and the provider.** `client.ts` and `provider.ts`: the address, the headers, the error envelope and retries; `x-goog-api-key` among the headers the log redacts; the shared contract suite, with a reply of two calls written by hand.
   - **3b. The list of models.** Narrowed by the adapter's table, with each model's window, output limit and levels. Split from 3 on 2026-11-21, when the client alone filled an increment.
4. **Set up from the page.**
   - The two settings: the key as a secret, masked like the others.
   - The configuration and `main.ts` build the provider.
   - The sheet's group with its note on free keys, and the picker's group.
   - The silence default, and `docs/settings.md`.
5. **A live check.**
   - The whole program against a stand-in, then against Google with the owner's key: a prompt, a tool round and a second turn, in the window.
   - A harder prompt, to see whether thought summaries come.
   - The notes go in `docs/research/`.

## The Usage panel, redone as money

On 2026-11-24 the owner asked for the Usage panel to be redone around billing, since the Monitor and the Context panel now show its tokens: what the account has spent, when its limit resets, and what each agent cost. Decided the same day in [ADR-0056](adr/0056-the-usage-panel-shows-money-each-agents-cost-and-the-accounts-month.md).

- **The account block, on top:** Anthropic's own figure for the month, read with an Admin key from its cost endpoint, hours behind and before credits; when the spend cap resets; the rate-limit headers already logged; a link to the Console's Billing page. No credit balance, which no API gives.
- **The session's spend, below:** each agent's cost, a subagent under its boss, from its calls' counts and a dated price table per provider, which the log records at start; what the cache saved; what the harness's own work cost.
- **Every figure says where it came from:** Anthropic's with the time its data is complete to, the harness's as an estimate at the table's date.
- **It reads well narrow:** the cards wrap, and below about 520px and about 260px an agent's row sheds what fits in its hover text.

Its increments, each with a brief of its own:

1. **The probe,** read-only and not billed, once the owner has an Admin key: the month's cost whole, by model and by cost and token type; whether the account is an organization; the rate-limit headers of a recorded response. A note and a recording with the amounts replaced.
2. **Prices in core:** the type, each provider's table carried in `providers_available`, Anthropic's and Gemini's tables read from their pricing pages that day, the endpoint's empty one, and `costOf` in `src/core/cost.ts`.
3. **Cost in the totals,** per conversation, per kind of call and per kind of token, with the cache's saving; the terminal's line for a conversation adds the estimate.
4. **The page, the session half,** with the narrow layouts. The old columns go; what the Monitor still uses stays.
5. **Rate limits from the log,** and a spend-cap refusal, with their card.
6. **The account read in the harness.**
   - 6a: the `ANTHROPIC_ADMIN_KEY` setting, its place in Settings, withheld from a command's environment and masked in results.
   - 6b: the `AccountReader` port, its SDK adapter and its events.
   - 6c: the `read_account` command, and the read when a session opens or the key is saved.
7. **The page, the account half.**
   - 7a: the month's card, Refresh, and the states with no key, an error and no data yet.
   - 7b: the reset, the Billing link, and the line for the other providers.
8. **A live check in the desktop window,** approved first.

## Agents and sessions, named and closed

On 2026-11-24 the owner sent eight notes from using the window; three asked for a right-click menu that renames or closes an agent, a subagent and a session's tab. Decided in [ADR-0057](adr/0057-an-agent-can-be-named-and-closed-for-good.md):

- **An agent's name is an event under it,** `agent_renamed`, by `rename_agent`. It is never sent, so a rename is taken while the agent answers. Every name the user gives is cleaned by `nameOf` in `src/core/command.ts`.
- **Closing an agent is for good,** `agent_closed` by `close_agent`: it takes no more prompts, its subagents close with it, and any turn among them stops with the cancel source `closed`. What it did stays in the log. `firstConversation` passes over closed agents.
- **A session's name is a file beside it,** `<session>.name`, which moves and goes with it, and each rename is `session_renamed` in the open log, by `rename_session`.
- **On the page,** a row of the Session panel offers Rename… and Close agent (a subagent, Close only), and a tab offers Rename…. The Session panel and the Monitor leave closed agents out; Usage keeps them, greyed and marked.

## Windows, natively

On 2026-11-25 the owner asked how to run the app on Windows, where it had never run. Decided the same day in [ADR-0058](adr/0058-transparentty-runs-on-windows-itself.md).

- **A native port, not WSL2,** tried on the owner's Windows PC, build by build.
- **`run_command` runs in Git Bash by default, with PowerShell as a choice in Settings.**
- **Windows' own folders:** settings in `%APPDATA%\transparentty`, beside the window's `desktop.json`; sessions, prompts, profiles and memories in `%LOCALAPPDATA%\transparentty`.
- **Builds, not small increments:** each one worth a try on the PC, with the documentation brought up to date in the same change (`CLAUDE.md`'s working agreement, rewritten that day).

Its builds:

1. **It works on Windows, started with `bun run desktop`.** Built on 2026-11-25. Its tests pass on the owner's Windows PC (2026-11-27); the window is not yet tried there.
   - The paths the model and the rules see use `/` on every system (`withinRoot`, `belowStart`), and on Windows the folder's check ignores case.
   - The folders fall back to `LOCALAPPDATA` and `APPDATA` on Windows.
   - `run_command` finds Git Bash (`src/system/shell.ts`), never WSL's `bash.exe`, names it in its description, and ends a command's Git Bash process group with Git Bash's `kill`, then its tree with `taskkill`, so what it started in the background ends with it.
   - The window finds `bun.exe`, sets the taskbar's application ID and, on Windows, its own icon (`desktop/icon.ico`), and stops the harness by closing its stdin (`--until-stdin-ends`), on every system.
   - `edit_file` and `write_file` keep a file's CRLF endings.
   - The tests skip named pipes and bash on Windows, and links where the system refuses them (`test/fixtures/system.ts`). On Windows alone, `run_command` is tried with the system's Git Bash and `taskkill`.
   - `.gitattributes` keeps every text file LF on Windows, so Biome and the recorded streams see what they see here.
   - Its checks for the owner's PC are in `todo.md`.
2. **It is an app on Windows.** To be briefed.
   - A Start-menu shortcut written with Electron's `shell.writeShortcutLink`, with an `.ico`.
   - `update.ps1`, with `install`, `build`, `menu`, `check` and `open`.
   - PowerShell as a choice in Settings, with a PowerShell reading of a simple command for the rules.
   - Names NTFS reads as another (a trailing dot or space, a stream) refused.
   - What the first try turns up.

## Finished subagents, the session's title, and prompts by type

On 2026-11-25 the owner sent two more notes, and added a third on seeing the plan. Decided in [ADR-0059](adr/0059-finished-subagents-leave-the-lists-a-session-is-titled-by-its-first-turn-and-prompts-show-their-type.md):

- **A subagent that is done leaves the Session panel and the Monitor.** Nothing in the harness changes: a subagent stays open, and its boss can speak to it again. The page lists a subagent only while one of these holds, which `listedAgent` in `gui/src/agent-status.ts` decides and `listedRowsOf` in `gui/src/conversations.ts` lays out:
  - it is not idle;
  - a running call of its boss names it;
  - it is the agent shown.

  Usage keeps every agent, and the boss's card still opens a finished subagent.
- **A new session's first agent is asked for the session's title** by the harness's own prompt file, `session-title.md`. The file is written when missing and is added after that agent's own parts, as a `prompt` part.
  - Its first reply ends with `<session-title>…</session-title>`.
  - Core records `session_titled {title}` once a session, under the model call, just before `prompt_suggested`.
  - `replyEndOf` in `src/core/session-title.ts` reads both tags, for core and the page.
  - The title names the tab in place of the first prompt (`summaryOf`, `applyOpenSessionEvent`). A name the user gives still comes first.
  - The terminal prints `[session title: …]`.
- **The Prompts panel shows each prompt's type,** Agent prompts and then Harness prompts, worked out from its name.
  - Each type holds the project's files, yours, and a stock group of the prompts the program ships, read only, listed even before your file is written.
  - `STOCK_PROMPTS` in `src/core/system-prompt.ts` is their one table.
  - A stock agent prompt can be copied into a new prompt.
  - Your file of a shipped prompt is reset, never deleted, and the harness refuses such a `delete_prompt` as `stock_prompt`.
  - New prompt refuses a name you already have.

## Known weak spots to revisit

- The canonical model is Anthropic-shaped. The third provider, Google's Interactions API, could keep the conversation on its side, but it is used with nothing stored and the whole conversation sent each time ([ADR-0052](adr/0052-gemini-is-a-third-provider-reached-through-the-interactions-api-with-nothing-stored.md)), so a provider that holds the conversation itself has still not tested it.
- Shell commands are opaque strings to the permission layer; rule matching on them is inherently approximate ([ADR-0004](adr/0004-permission-model.md)).
- Two interfaces mean every new kind of event is presented twice. The terminal one is kept plain to hold that cost down; if it grows, the cost returns.
- The local protocol server can cause shell commands to run: a prompt it accepts starts a turn whose tools run them, and the approvals, the rules a run or a profile keeps, and the settings with their keys are set through it. Loopback and a token are not enough on their own (see the design rules above, and the three checks in [ADR-0009](adr/0009-local-protocol-and-its-security-boundary.md)). It was reviewed on 2026-11-14, before Milestone 6's tools ([`research/2026-11-14-local-server-review.md`](research/2026-11-14-local-server-review.md)): a slow client is now bounded and the socket part is tested over loopback.
- A long event log is drawn as its newest rows in the Events, Inspector and Calls panels ([ADR-0051](adr/0051-a-list-panel-draws-its-newest-rows-and-can-stop-recording.md)), but the Agent panel draws a long conversation whole. Every row a panel draws is built, even where the browser skips painting the rows off screen.
- Hand-editing the context can make the model refer to something it can no longer see, and most users of other harnesses are never asked to curate context at all. Full control is aimed at a user who wants it. For a session nobody curates, the harness summarizes the turn so far when the context nears a model's known window ([ADR-0044](adr/0044-when-the-context-nears-the-window-the-harness-summarizes-the-turn-so-far.md)), with no switch: only emptying its two prompt files stops it; shortening tool results and summarizing old turns ([ADR-0032](adr/0032-tool-results-are-rationed-as-edits-and-old-turns-summarized.md)) wait for the user to ask.
- Every event of a session that has begun, the wire traffic included, is kept in its file until the user deletes the session ([ADR-0027](adr/0027-a-session-is-the-event-log-on-disk-resumed-by-appending.md)). Nothing bounds how large that file grows.
