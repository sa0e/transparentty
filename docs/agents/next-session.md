# Handoff notes for the next session

Written 2026-11-11 at the end of the third working session, after Milestone 2 was closed and merged, the interface direction was changed, and a landscape check set the longer-term goals. Read this before starting milestone G1. It records what is not obvious from the code, the ADRs or the git history. When a note here stops being true, fix or delete it.

## Where things stand

- **Milestones 0, 1 and 2 are complete.** 156 tests pass with `bun run check`.
- **All of it is on `main` and pushed.** On 2026-11-11 the owner asked for the work to be pushed and brought to `main`. `main` was fast-forwarded, with no merge commit, in the primary checkout (`/home/sa0e/Projects/transparentty`) and pushed to the private repo `sa0e/transparentty`.
- **The direction changed after Milestone 2, and the next milestone is G1, not Milestone 3.** The owner decided on a graphical interface with panels, built in web technology, beside a plain terminal one. It is recorded in [ADR-0007](../adr/0007-graphical-interface-in-web-technology.md) and `architecture.md` (commit `3cbbc70`, documents only). No code for it exists.
- **A landscape check set the longer-term goals without changing the order of the roadmap.** Six candidate features were compared with what current harnesses ship. The report and its notes are in [`../research/`](../research/), and what the owner agreed from it is the section "Direction after the landscape check" in `architecture.md` (commit `d33fe46`, documents only). Read that section before briefing any G1 increment: it tightened increments 1 and 3.
- **Two session branches are left over on origin**, both fully contained in `main`: `claude/milestone-2-start-bf429e` and `claude/milestone-5-continuation-f28fa8`. Deleting them is the owner's call; nothing depends on them.
- **The second branch name is misleading.** It says "milestone-5" because the third session opened with "start Milestone 5". That turned out to mean the next step of Milestone 2 (my guess: increment 5 was meant). Roadmap Milestone 5, tools and the agent loop, is not started, and Milestones 3 and 4 come before it.
- **What the user sees now:** `bun run start "Say hi in five words"` prints the thinking summary and then the answer while they arrive. With `--wire` the raw event stream prints live and the reply follows once the stream has ended. With `2>/dev/null` only the answer is printed.

**Before anything else next session:** run `git branch -a` and `git log --oneline -3`, and compare with the list of commits below. A new session gets a fresh branch cut from `main`, in the same worktree folder (`.claude/worktrees/milestone-2-start-bf429e`, named after an older session). Work that is not merged into `main` is therefore invisible to the next session, which then also reads old notes. That happened at the start of the third session, when Milestone 2 was half done on an unmerged branch, and it cost a round of confusion. If `main` does not end with a commit that carries these notes, say so before doing anything else.

The session-three commits:

| Commit    | What                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------ |
| `3a5c67d` | The wire observer reports a response as start, chunks and end; the printer chooses by content type; ADR-0006 |
| `2547278` | `streamMessage` on the client: an async generator from HTTP body to `StreamEvent`s                           |
| `9430d34` | `src/ui/stream-renderer.ts` and `createLineWriter`; `main.ts` streams                                        |
| `2c482c0` | The non-streaming path and its two JSON fixtures removed; `architecture.md` brought up to date               |
| `3cbbc70` | ADR-0007 and the revised `architecture.md`: the GUI decision and milestone G1                                |
| `d33fe46` | The landscape report under `docs/research/` and the direction section in `architecture.md`                   |

The path a reply takes today: `fetch` body → `TextDecoder` → `createSseParser().push` → `toStreamEvents` → in `main.ts`, `applyStreamEvent` and then `renderer.render` → `completeReply` for the stop reason and token counts.

The roadmap and design live in [`../architecture.md`](../architecture.md); decisions with alternatives are in [`../adr/`](../adr/).

## How the owner works

The working agreement is in `CLAUDE.md` and was followed all session. Observations beyond it:

- **They want to take part in design decisions.** Each increment's brief raised its open points as questions with two or three concrete options, a sketch for each, and a recommendation. In the third session they chose the recommended option all eleven times, as in the second. That is still not a reason to stop asking: in the first session they answered with their own variant.
- **When the request does not match the repository, say so in plain text first.** The third session opened with a request that contradicted these notes. I answered with a question dialog and they dismissed it; what they wanted was the facts (what git shows, what is and is not done), and then the questions.
- **They commit after every increment**, by asking for it, as a single commit. Never commit or push unasked. When Milestone 2 closed they asked for the branch to be pushed and then brought to `main`; offer both when a milestone closes, since unmerged work is lost on the next session (see above). `main` is checked out in their primary folder, so the fast-forward has to be run there, and only when that folder is clean. Commit messages have a subject, a short paragraph on why, a body with bullets, and the co-author line.
- **They ask "where does X go?" about anything that might be silently lost.** Every brief and every report had an explicit list of what is dropped or not covered. Keep doing that.
- **Increments are meant to stay near 150 lines of source.** Session three: 168 added, 103, 180, then 24 added with 139 removed. Both overruns were reported at the top of the summary and committed without comment. My reading, unchanged: an honest report matters more to them than the number. My estimates ran low twice; add a margin for doc comments.
- **Live API calls cost them money.** One was made in the third session, after they approved it in a question that named the prompt and the cost. Prefer the recorded fixture and the offline stub (see "Environment facts").
- **Facts from documentation are checked, not remembered.**
- **Their background is C# and enterprise software, not web development.** They said so when the GUI came up, and their first instinct was that web applications are slow and second-rate. Explaining the trade-offs plainly, with a mapping to what they know (XAML to HTML, `ResourceDictionary` themes to CSS variables, MVVM to component frameworks), settled it. Do not assume web vocabulary.
- **They think visually, and a picture changed the plan.** Three terminal layouts drawn as mockups made them say what they actually wanted, which was none of the three. Show something to look at early when the subject is the interface. The mockups were drawn in the conversation and are not in the repository; ADR-0007 lists the panel set they established.
- **They push back on a recommendation when it does not sit right**, and want the honest downsides, not reassurance. They challenged the web approach once and accepted it after the costs (memory, startup, long lists) were stated next to the benefits.
- **They use a coding agent for nearly everything on their PC and their Mac**, and still want this project on the coding-harness side, not the always-on personal-agent side. They said so when asking how the harness could differ from mainline ones.
- **They ask for an opinion, not only a summary.** After the landscape report they asked what I thought the takeaways were, and added that they liked where the project was already heading. Say first whether a finding confirms or changes the plan, then give a ranked view.
- **The hand-off notes are rewritten when a milestone closes**, as a step of their own after the last increment is reviewed, not only at the end of a session. They chose this in the third session.

## Decisions made in conversation that are not in an ADR

Still in force from earlier sessions:

- **Name:** `transparentty`. `-vvv` is a candidate for the maximum-verbosity flag when verbosity levels are designed.
- **No short command yet.** The program is run with `bun run start`.
- **Default model is `claude-opus-5-5`**, chosen by the owner. Override with `TRANSPARENTTY_MODEL`.
- **Thinking summaries are on by default** (`TRANSPARENTTY_THINKING=omitted` turns them off).
- **A polished, customizable, themeable UI is a real goal**, deliberately late. Themes last.
- **`zod` is deferred** to Milestone 5. There are still no runtime dependencies.
- **There is no session-handoff skill, on purpose.** The procedure lives in `CLAUDE.md` under "Ending a session".

The stream event model, decided on 2026-11-11 in the second session:

| Question                                    | Decision                                                                                               |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Where the accumulator lives                 | In `src/core/`, with minimal provider-neutral types. Roles and history wait for Milestone 3.           |
| How the thinking signature travels          | As its own `block_metadata` event carrying opaque `providerMetadata`. A second one for a block throws. |
| Where usage is merged                       | In core. Events carry a `UsageUpdate` (running totals), and `mergeUsage` overlays later on earlier.    |
| How the end of a reply is modelled          | Two core events: `message_delta` (stop reason if known, plus usage; may repeat) and `message_end`.     |
| How a mid-stream provider error is modelled | `ApiError` with `status: undefined`.                                                                   |

One principle runs through them: **the adapter's mapping keeps no memory between records, and anything that needs combining is combined in core.** The owner confirmed it a fourth time in the third session (see "truncation" below). If a later design needs a stateful adapter, raise it.

Decided on 2026-11-11 in the third session (the observer protocol, the chunk payload and the printer's content-type rule are in ADR-0006 and not repeated here):

| Question                                 | Decision                                                                                                                                                         |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The shape of `streamMessage`             | A lazy async generator. Nothing is sent until the first `next()`, and every failure is thrown from the iteration.                                                |
| Who detects a truncated stream           | Each layer its own. A body that ends mid-record is the client's `NetworkError`. One that ends between records without `message_stop` is left to `completeReply`. |
| How unrecognized stream events are shown | Held back and printed when the reply ends, one note per type with a count. An unrecognized block is flagged where it starts.                                     |
| Rendering under `--wire`                 | The raw stream prints live; the reply is rendered after the stream ends, through the same renderer, so the two do not run together on a terminal.                |
| The two non-streaming JSON fixtures      | Deleted. They are in git history, and `test/fixtures/README.md` names them.                                                                                      |

Two things in the code are my proposals that the owner saw in a brief and did not object to, rather than choices they made:

- A caller that stops reading a stream early, or a record that maps to an error, is reported to the observer as `requestFailed` with the reason, and the rest of the body is cancelled.
- `architecture.md` says, under "Still provisional", that tool calls are expected to become a block type with an input delta in the index-addressed scheme. I flagged this as my judgement in the report. Confirm it when Milestone 5 is designed.

Still on offer, unanswered: an ADR for the stream event model. Its decisions are recorded only in the tables above and in commit messages. The first increment of G1 builds the `AgentEvent` envelope on top of that model, which is a natural moment to write it.

The interface decisions of 2026-11-11 are in ADR-0007 and are not repeated here. Read its "Decision" section with care: it separates what the owner chose (GUI over a full terminal UI, a plain terminal UI kept, web technology, G1 before Milestone 3) from what I proposed and they did not object to (a separate GUI process, Electron as the eventual wrapper, one event log behind every panel, dependencies allowed in the GUI only, loopback and a token). Confirm each proposal when its increment is briefed.

The direction of 2026-11-11 is in `architecture.md` under "Direction after the landscape check" and is not repeated here. The owner agreed to the takeaways as I listed them in conversation; the wording in the document is mine. Around it:

- **The order to build toward** was said in conversation and is not in the document. First fork, replay and compare together with edit-and-resend; next the audit half of permissions; later editable context; named scopes alongside. The owner did not object. Treat it as my proposal.
- **"Schedules" in the not-goals list is my addition.** The document says "runs started by inbound messages or schedules". The owner agreed to staying session-bound and user-started; scheduled runs were not named. I flagged it and got no answer.
- **ADR-0007 item 8 still says "loopback only and requires a token".** `architecture.md` now asks for more (no listener unless asked, the token checked before the first message, Origin and Host validated). I left the ADR alone because item 8 is confirmed when its increment is briefed. Update or supersede it then.

## Environment facts that cost time

- **A worktree has no `.env`.** The file is gitignored, so it stays in the main checkout. Run anything that needs the key with `bun --env-file=/home/sa0e/Projects/transparentty/.env run <script>`. Bun loads the file; never read or print it. Checking only whether it exists is fine.
- **The whole program can be exercised offline, for free.** Start a small Bun server on `127.0.0.1` that answers `POST /v1/messages` with `test/fixtures/anthropic/stream-thinking-summarized.sse` in small pieces a few milliseconds apart, then run `ANTHROPIC_API_KEY=anything ANTHROPIC_BASE_URL=http://127.0.0.1:<port> bun src/main.ts "prompt"`. Serving only the first N bytes imitates a stream that breaks off; a JSON body with status 400 exercises the error path. The stubs used in the third session were throwaway files outside the repository. Worth offering: keep one in `scripts/`.
- **The shell is zsh.** Write `"${branch}:path"` rather than `$branch:path` (zsh reads `:p` as a modifier), and quote globs such as `--include='*.ts'`.
- **OpenSnitch runs on this machine** and filters outbound connections per binary. `/usr/bin/bun` is allowed. Symptom of a blocked binary: connections time out while `curl` and Node work. Evidence is in `/var/log/opensnitchd.log`. Never change firewall rules; tell the owner and wait. Any new binary that needs the network will hit this.
- **Toolchain:** Bun 1.4.4, TypeScript 7.0.2, Biome 2.6.6.
- **Biome formats Markdown and reflows TypeScript.** Run `bun run format` after writing any file and before `bun run check`, or lint fails. It rewrites files on disk, so re-read a file before editing it by exact match.
- **The `deep-research` skill writes to `reports/` and `research_notes/` at the repository root**, with spaces in the file names. Biome then fails lint on them until `bun run format` is run. The one report so far was moved to `docs/research/` under a dated name.
- **`tsconfig.json` includes `scripts/`**, so scripts are typechecked. `Bun.*` and `process` are allowed there.
- **Strict compiler settings that shape the code:**
  - `noPropertyAccessFromIndexSignature`: read fields of a `Record<string, unknown>` by destructuring, not dot access.
  - `exactOptionalPropertyTypes`: build objects with optional fields using a conditional spread, never by assigning `undefined`.
  - `erasableSyntaxOnly`: no enums and no constructor parameter properties.
  - `noUncheckedIndexedAccess`: indexing an array yields `T | undefined`.
- **A `ReadableStream` that is errored drops what it had queued.** A test body that should deliver a piece and then break must use `pull`, one step per read, as `bodyOf` in `client.test.ts` does.
- **The official streaming guide** is at `https://platform.claude.com/docs/en/build-with-claude/streaming.md` and can be fetched. The `claude-api` skill bundles a shorter reference; load it before writing provider code.

## What the live API taught us

Verified with real calls on 2026-11-10 (non-streaming, a path that no longer exists in the code):

- Requests need `x-api-key`, `anthropic-version: 2026-10-21` and `content-type`.
- A response contains a `thinking` block before the text even when no thinking setting is sent. Its text is empty and it carries a `signature`.
- Sending `thinking: {"type": "adaptive", "display": "summarized"}` fills that block with a readable summary.
- `usage.output_tokens` includes thinking; the share is in `usage.output_tokens_details.thinking_tokens`.
- The body arrives Brotli-compressed and is decoded by `fetch` before our code sees it.
- Response headers include rate-limit counters and account identifiers. Never commit headers; fixtures record bodies only, with the message `id` and thinking `signature` replaced by placeholders.

Verified with one real streaming call on 2026-11-11 (the recording):

- `"stream": true` returns `content-type: text/event-stream; charset=utf-8`.
- The event order is `message_start`, then per block `content_block_start`, deltas and `content_block_stop`, then `message_delta` and `message_stop`. Every record's JSON `type` repeats its SSE `event:` name.
- Line endings are LF only. There were no comment lines and no `id:` or `retry:` fields.
- **Most `data:` lines pad their JSON with a run of spaces before the closing brace.** The guide does not mention it. My guess is that it hides token lengths from anyone watching packet sizes; that is unverified. `JSON.parse` ignores it.
- One `ping` arrived, right after the first `content_block_start`.
- Usage is reported twice. `message_start` has the input count and a preliminary output count. `message_delta` has the final output count and the thinking share.
- The thinking block starts with `"signature": ""`. The real signature arrives in a single `signature_delta` just before `content_block_stop`.
- Deltas split mid-word.
- `message_delta` also carries `stop_sequence`, `stop_details` and `container`, which we do not model.

Verified with one real call through the finished CLI on 2026-11-11 (`bun run start "Say hi in five words"`):

- The whole streamed path works against the real API: thinking summary, answer, `end_turn`, and `15 in · 26 out (13 thinking)`.
- The first output appeared about 1.9 seconds after the process started; the rest followed within about 0.1 seconds. The reply is too short to say more about pacing.
- Not exercised against the real API: `--wire`, any error status, any mid-stream failure. Those were checked against the offline stub only.

Taken from the official streaming guide on 2026-11-11 and not yet seen by us:

- A stream has "one or more `message_delta` events". We have only seen one.
- The `usage` on `message_delta` is cumulative, and may carry only `output_tokens`.
- A mid-stream error looks like `event: error` with `{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}`. Only `overloaded_error` is named.
- `ping` events can appear anywhere, in any number.
- New event types may be added and clients should handle unknown ones gracefully.
- With server-side fallback, a `fallback` content block arrives as a start and stop pair with no deltas. We do not send that parameter.

Taken from the API reference and not yet verified by us:

- On API version `2026-10-21`, sending `temperature`, `top_p` or `top_k` returns a 400.
- Thinking blocks must be sent back unchanged, signature included, when history is replayed. This is why history is append-only, and it matters from Milestone 3.
- Current models reject a forced `tool_choice` (`any` or a named tool). Relevant in Milestone 5.
- A response can stop with `refusal` or `pause_turn`; neither is handled beyond printing the stop reason.

Taken from the landscape report of 2026-11-11. Its sources were read through a summarizing tool and not checked again, so verify each claim against its source before a design relies on it:

- Anthropic's compaction summary can be read but is signed, and a changed one is rejected with a 400. OpenAI's is encrypted. An editable summary therefore needs our own summarizer.
- Server-side clearing of tool results selects by age and tool name, not by item, and invalidates the cached prefix.
- A web page in the user's browser can reach a server on loopback, and WebSocket connections are not covered by CORS. The report lists five vulnerabilities of this kind in agent products.
- "Not found" in the report means not found in one pass, not that a feature does not exist.

## Known debts

| Debt                                                                                                                   | Planned fix                                                   |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `main.ts` hard-codes a 120 second timeout, which bounds the whole stream                                               | Milestone 3: cancellation and retries                         |
| `ApiError` has no notion of "retryable", `retry-after` is not read, and nothing reads `ApiError.status`                | Milestone 3: retry classification                             |
| The client takes and sends Anthropic wire types; there is no `Provider` port in core yet                               | Milestone 3 or 4, when canonical messages exist               |
| `completeReply` throws when no input or output token count was ever reported                                           | Milestone 4: some OpenAI-compatible endpoints report none     |
| A token count that is not a number is treated as not reported, without a word                                          | Milestone 4, with the point above                             |
| `stopReason` in core is the provider's own string                                                                      | Milestone 4: normalize once the second provider is known      |
| No contract suite asserts that every adapter reports its exchanges and redacts credentials (promised in ADR-0005)      | Milestone 4                                                   |
| Content streamed into an `unrecognized` block is not kept in the reply                                                 | Milestone 5, when tool calls are modelled                     |
| `stop_sequence`, `stop_details`, `container` and other unmodelled fields are dropped, visible only under `--wire`      | Later: an ignored-fields report; `stop_details` with refusals |
| A reply that fails mid-stream prints no tokens line, because usage is taken only from a completed reply                | Milestone 3 or 10: show what the draft holds                  |
| A caller that stops reading at `message_end` is reported to the observer as having stopped early                       | Revisit if a consumer ever does that                          |
| A success response that is not an event stream, or has no body, gets no check of its own; it fails as a truncation     | Revisit with the second provider                              |
| The wire printer prints live only for `text/event-stream`                                                              | Milestone 4, if a provider streams another format             |
| Wire reports carry no timing, pair by object identity and pass raw error objects; none of that crosses a process       | G1, first increment: the event envelope                       |
| The wire view prints and forgets; nothing can be inspected after the fact                                              | G1: the in-memory event log; Milestone 8 makes it persistent  |
| `main.ts` has no unit tests and now holds the event loop and the `--wire` hold-back; it was verified by running it     | G1: it changes shape when the event log arrives               |
| `CLAUDE.md` still says "terminal coding agent" and "presentation lives only in `src/ui/`"                              | G1, when the GUI gets its own directory (ADR-0007)            |
| ADR-0007 item 8 asks less of the local server than `architecture.md` now does                                          | G1, third increment: update or supersede the ADR              |
| Evicting an item from the sent context may conflict with the rule that replayed thinking blocks need unaltered history | Milestones 10 and 11; test against the live API first         |
| The project's name means "transparency, in a TTY" and the project is no longer terminal-only                           | The owner's call; undecided                                   |
| `scripts/record-stream.ts` does its own `fetch` instead of using the client                                            | When a second recording is needed                             |
| ADR-0005's other "revisit" items: traces that outlive the session, more than one observer at a time                    | Milestone 8                                                   |

## What is left

Milestone 2 has nothing left. The plan approved at the start of the third session covered increment 5 only and is fully carried out; nothing from it is outstanding.

Open with the owner:

1. The ADR for the stream event model, yes or no.
2. Whether to delete the two leftover session branches on origin.
3. Whether the project keeps its name.
4. Whether scheduled runs are really a non-goal (see the decisions section).

**Next: milestone G1, event log and first panels.** Its six proposed increments are listed under "Roadmap" in `architecture.md`; the owner has seen the list but each increment still gets its own brief. Nothing of it exists. What follows is my suggestion for the opening design discussion of the first increment (the `AgentEvent` envelope and the event log), not a plan the owner has seen:

- **What "complete enough to resend" means.** `architecture.md` now says the log keeps each request as it was sent, so it can be rebuilt and sent again. Credentials are redacted in every view and log, so a resend has to add them back from configuration. Decide what is stored (the body in full, headers redacted) and say what that costs in memory.
- **Where time comes from.** Core is pure and may not read the clock. Timestamps on events need an injected clock, which is a new port.
- **Whether the one-line summary is data or presentation.** ADR-0007 says every event has a summary and a detail; `architecture.md` says events carry meaning, not presentation. My leaning: the event carries structured facts and each interface writes its own line from them. Raise it; the two documents pull in different directions.
- **What happens to `WireObserver`.** It can stay as the adapter-facing port with one observer that writes wire events into the log, or the log can replace it. The first keeps ADR-0005 and ADR-0006 intact.
- **Ids and links.** Who issues ids, and how a wire exchange, the stream events it produced and the turn they belong to point at each other.
- **Errors as data.** `requestFailed` passes an `unknown` today. An event needs a serializable description that still says enough.
- **The log's interface.** Append, read from a position, and subscribe. It becomes the persistent session log in Milestone 8, so its shape should not fight that.

Things to check rather than remember before the later G1 increments: the current state of component frameworks and docking-layout libraries, and what a loopback server needs to be safe against a web page in the user's browser calling it. The landscape report has a section on the second, with the advisories it draws on; start there, and check the sources.

**Then Milestone 3: conversation.** History, cancellation, retry and backoff, with prompts and cancellation arriving as commands from an interface rather than from a terminal REPL. My earlier suggestions for it still stand:

- **Canonical messages.** `AssistantReply` covers one reply; history needs a `Message` with a role, and a user message type. The wire request type `WireRequestMessage` carries `content: string` today. Replaying an assistant turn means sending its blocks back as an array, thinking block and signature included and unchanged, so the request builder has to grow.
- **Where the `Provider` port goes.** Today `main.ts` calls `AnthropicClient.streamMessage` with a wire-shaped request. Whether a core `Provider` that takes canonical messages lands in Milestone 3 or waits for the second provider in Milestone 4 is a question for the owner.
- **Cancellation.** One `AbortSignal` per turn, set off by a cancel command (Ctrl-C in the terminal), replacing the 120 second timeout. An abort already travels through `streamMessage` untouched and is reported as `requestFailed`.
- **Retry and backoff.** Hand-written, as `CLAUDE.md` says. It needs a "retryable" classification on `ApiError` and `NetworkError`, `retry-after`, and a rule for streams: my assumption is that a request may be retried only while no event has been handed to the caller. Every retry is an event.
- **The first live facts to verify:** that a replayed thinking block with its signature is accepted, and what a 429 or 529 actually looks like.

End-to-end check that holds today: `bun run start "Say hi in five words"` shows thinking, then the answer, arriving live; adding `--wire` shows the raw SSE text as it arrives and the reply after it; adding `2>/dev/null` prints the answer alone.
