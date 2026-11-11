# Architecture

Status: living document. Type sketches here are provisional; the code is the source of truth once a milestone lands. Decisions with real alternatives are recorded in [`adr/`](adr/).

## Purpose and scope

**transparentty** (transparency, in a TTY) is a terminal coding agent: started in a project directory, it holds a conversation with an LLM and lets the model read, search, edit files and run commands there, under the user's control. It is a learning project, so clarity of the mechanism beats feature count and performance.

Out of scope: IDE integration, chat-gateway or multi-user operation, hosted execution.

## Guiding principle: transparency

The user can see anything the harness does on their behalf, if they choose to. Nothing is hidden by design; detail is hidden only by default, to keep the screen readable.

What must be inspectable:

- **The exact request sent to the model**: system prompt, every message, tool definitions and parameters.
- **The response as received**: stream events, stop reason, token usage.
- **Every tool call**: the validated input, the permission decision and what produced it (a rule or a prompt), and the full result returned to the model.
- **Everything the harness does on its own initiative**: retries, injected context such as project instructions, compaction, and later hook runs, MCP traffic and subagent conversations.

How the design supports it:

- The UI learns everything through the `AgentEvent` stream, so anything worth seeing is an event. How much is shown is a rendering choice, not a separate code path.
- The provider adapters are our own code down to the bytes ([ADR-0003](adr/0003-raw-http-before-sdk.md)), so the raw wire traffic can be surfaced by an observer rather than pried out of a dependency.
- The append-only session log is a complete record of a conversation, not a summary of it.

Limits:

- **Credentials are redacted.** API keys and auth headers never appear in any view or log.
- **We can only show what the provider returns.** Some models return their reasoning summarized or not at all. The harness asks for reasoning summaries by default, reports thinking token counts with every reply, and says so when reasoning was withheld rather than hiding the gap.

The mechanism is built up incrementally. Its first piece, reporting raw HTTP traffic to a `WireObserver` and printing it behind `--wire`, is recorded in [ADR-0005](adr/0005-wire-observer.md); how a response is reported while it streams is in [ADR-0006](adr/0006-wire-observer-streaming.md). Verbosity levels, persistent traces and inspection commands are not designed yet.

## Requirements

**Functional**

- Streamed conversation with a model, against either the Anthropic Messages API or any OpenAI-compatible Chat Completions endpoint.
- An agent loop: the model requests tool calls, the harness executes them and feeds results back until the model is done.
- Core tools: read, glob, grep, write, edit, shell.
- A permission gate between the model's request and the tool's execution.
- Later: sessions, project instruction files, caching and cost reporting, compaction, slash commands and skills, hooks, an MCP client, subagents.

**Non-functional**

- Transparent: every action the harness takes is observable on demand (see the guiding principle above).
- Pleasant to use: an elegant, easy, customizable terminal UI is a goal in its own right, with theming as a late, optional layer (see User interface below).
- Understandable: each layer small enough to read in one sitting, and testable without a network.
- Safe by default: nothing writes or executes without passing the permission policy.
- Cancellable: Ctrl-C stops the model stream and any running tool promptly.
- Few dependencies: each one justified in writing.

**Constraints**

- One developer, no deadline, single machine (Linux).
- TypeScript on Bun, using only web-standard and `node:` APIs in `src/` ([ADR-0001](adr/0001-typescript-on-bun.md)).

## Components

```
            ┌──────────── ui/repl (renders AgentEvents, asks permission) ────────────┐
            │                                                                        │
 user ──▶ main.ts (composition root)                                                 │
            │                                                                        ▼
            ▼                                                               PermissionPrompter port
   ┌──────────────────────────── core (pure, no I/O) ────────────────────────────┐
   │  messages      canonical Message / ContentBlock unions                      │
   │  events        StreamEvent (provider → core), AgentEvent (core → UI)        │
   │  accumulator   folds StreamEvents into one assistant message                │
   │  agent-loop    async generator: model → tools → model … until done          │
   │  ports         Provider, Tool, PermissionPolicy, SessionStore               │
   └───────┬───────────────────┬──────────────────┬─────────────────┬────────────┘
           ▼                   ▼                  ▼                 ▼
   providers/            tools/             permissions/       session/
   ├ sse (shared)        read, glob, grep   rule engine        JSONL append-only log
   ├ http (retry)        write, edit, bash  + settings file
   ├ anthropic/          registry
   └ openai-compat/
```

**Dependency rule.** `core/` imports nothing outside itself. Every other directory may import `core/`, and none of them import each other. `main.ts` is the only file that knows all the concrete classes; it builds them and hands them to the core by constructor injection ([ADR-0002](adr/0002-ports-and-adapters-with-canonical-messages.md)).

## One turn, end to end

1. The REPL reads a line and appends a user message to the history.
2. The agent loop asks the `Provider` to stream a response to the full history plus tool definitions.
3. The provider adapter makes the HTTP request, parses SSE bytes into records, and maps the vendor's events to normalized `StreamEvent`s.
4. The loop forwards deltas to the UI as `AgentEvent`s while the accumulator folds them into one assistant message.
5. At `message_end` the loop inspects the stop reason:
   - `end_turn`: append the assistant message; the turn is over.
   - `tool_use`: validate each requested input against its schema, ask the `PermissionPolicy`, execute what is allowed, and append **one** user message carrying every tool result. Go to step 2.
   - `max_tokens`, `refusal`, `pause_turn`: each handled explicitly, never treated as "done".
6. Every appended message is also written to the session log.

## User interface

A polished terminal UI is a goal of the project, not an afterthought: easy to use, good-looking, customizable, and eventually themeable. It is also where the transparency principle becomes usable, since requests, tool calls and decisions need somewhere to be inspected.

It comes late on purpose. The early milestones use a plain line-based REPL so attention stays on the protocol and the loop. What we do from the start is keep the door open:

- **The UI is an adapter.** It consumes `AgentEvent`s and answers prompts through ports. The core never formats text, picks a colour or knows a terminal exists, so replacing the REPL with a full-screen UI must not touch `core/`.
- **Events carry meaning, not presentation.** An event says "tool call denied by rule X", never "print this line in red".
- **Styling goes through semantic tokens.** Even the first REPL names what it is styling (`muted`, `error`, `toolName`) and resolves those names in one place. A theme later is a different token table, not a rewrite.
- **User-facing choices go through configuration** (verbosity, key bindings, layout) rather than constants, as each one comes up.

Not decided: how the full-screen UI is rendered (a framework or hand-written), its layout, and the theme format. That gets its own design discussion and ADR.

## Core types

### Built

These exist in `src/core/` (`reply.ts`, `stream-event.ts`, `usage.ts`); the code is the source of truth and this is a summary.

```ts
type AssistantBlock =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string; providerMetadata?: unknown }
  | { type: "unrecognized"; providerType: string; raw: unknown };

type AssistantReply = {
  id: string;
  model: string;
  blocks: AssistantBlock[];
  stopReason: string; // the provider's own word until Milestone 4 normalizes it
  usage: Usage;
};

type StreamEvent =
  | { type: "message_start"; id: string; model: string; usage: UsageUpdate }
  | { type: "block_start"; index: number; block: AssistantBlock }
  | { type: "text_delta"; index: number; text: string }
  | { type: "thinking_delta"; index: number; text: string }
  | { type: "block_metadata"; index: number; providerMetadata: unknown }
  | { type: "block_stop"; index: number }
  | { type: "message_delta"; stopReason?: string; usage: UsageUpdate }
  | { type: "message_end" }
  | { type: "unrecognized"; providerType: string; raw: unknown };
```

Blocks are addressed by `index`. Usage arrives in pieces as running totals and is merged in core. The adapter maps each wire record on its own and keeps no memory between records; anything that needs combining is combined by the accumulator (`applyStreamEvent`, then `completeReply`).

### Still provisional

Roles and history arrive in Milestone 3, tool calls in Milestone 5. Tool calls are expected to become a block type with a delta for its input, in the same index-addressed scheme, rather than the separate `tool_call_*` events sketched earlier.

```ts
type ContentBlock =
  | AssistantBlock
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; toolUseId: string; content: string; isError: boolean };

type Message = { role: "user" | "assistant"; content: ContentBlock[] };

interface Provider {
  stream(request: ModelRequest, signal: AbortSignal): AsyncIterable<StreamEvent>;
}

interface Tool<Input> {
  name: string;
  description: string;
  inputSchema: Schema<Input>; // one definition: TS type, runtime validator, JSON Schema
  readOnly: boolean;
  execute(input: Input, ctx: ToolContext): Promise<ToolResult>;
}
```

## Invariants

- **History is append-only.** Past messages are never edited or reordered. Prompt caching is a prefix match, and current Anthropic models reject replayed thinking blocks whose surrounding history was altered. Compaction starts a new history from a summary instead of rewriting the old one.
- **Provider-specific data is opaque to the core.** Thinking signatures and similar fields ride along in `providerMetadata` and are replayed unchanged by the adapter that produced them.
- **Tool failures are data.** A failing tool returns `isError: true` to the model; it does not throw through the loop.
- **Model output is untrusted input.** Tool input is validated before execution, and tool-input JSON assembled from a stream is parsed defensively.
- **One cancellation path.** A single `AbortSignal` per turn reaches `fetch` and every tool.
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

| #     | Milestone                                               | Main concept                                  |
| ----- | ------------------------------------------------------- | --------------------------------------------- |
| 0     | Scaffold and decisions                                  | Toolchain, ADRs                               |
| 1     | Hello, model                                            | Messages API request shape                    |
| 2     | Streaming                                               | SSE framing, assembly as a fold               |
| 3     | Conversation and REPL                                   | History, cancellation, retry and backoff      |
| 4     | Second provider                                         | What the abstraction must hide                |
| 5     | Tools and the agent loop                                | Tool-use protocol, the loop                   |
| 6     | Core toolset                                            | Edit staleness, shell control, parallel reads |
| 7     | Permissions                                             | Policy between loop and tools                 |
| 8     | Sessions                                                | Event log, resume                             |
| 9     | System prompt and project instructions                  | Prompt assembly                               |
| 10    | Caching and cost                                        | Prefix stability, usage accounting            |
| 11    | Compaction                                              | Context budgeting                             |
| 12    | SDK swap                                                | Testing the abstraction                       |
| 13–16 | Slash commands and skills, hooks, MCP client, subagents | Extension points                              |

Milestones 0 to 2 are complete. Each milestone begins with a short design discussion and may add ADRs.

A full-screen, customizable UI follows the core milestones; where exactly it lands is decided once the event stream has settled. Themes come last.

## Known weak spots to revisit

- The canonical model is Anthropic-shaped; a third provider with a different structure (for example a stateful responses-style API) would test it hard.
- Shell commands are opaque strings to the permission layer; rule matching on them is inherently approximate ([ADR-0004](adr/0004-permission-model.md)).
- A plain REPL cannot render concurrent tool output well; the full-screen UI may need to arrive earlier than planned once parallel tools and subagents exist.
- Transparency so far covers HTTP traffic only, printed on demand. Full wire traces are large, so what is kept, where, and for how long needs a deliberate design.
