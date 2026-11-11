# Handoff notes for the next session

Written 2026-11-11 at the end of the second working session. Read this before continuing Milestone 2. It records what is not obvious from the code, the ADRs or the git history. When a note here stops being true, fix or delete it.

## Where things stand

- Milestones 0 and 1 are complete and on `main`, pushed to the private repo `sa0e/transparentty`.
- **Milestone 2 (streaming) is half done: increments 1 to 4 of 8 are committed.** 132 tests pass with `bun run check`.
- **That work is not on `main`.** It lives on the branch `claude/milestone-2-start-bf429e`, four commits ahead of `main`, checked out in the worktree `.claude/worktrees/milestone-2-start-bf429e`. Nothing on the branch is pushed. These notes are on that branch too, so a session started from `main` sees the old notes. Before anything else, check which branch you are on, and ask the owner whether to merge the branch into `main` or keep working on it.
- **Nothing the user can see has changed yet.** `bun run start "Say hi in five words"` still makes the non-streaming call from Milestone 1. The streaming pieces exist and are tested, but nothing calls them outside tests.

What the four commits added:

| Commit    | What                                                                                                                              |
| --------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `cbb5630` | `scripts/record-stream.ts` and the recording `test/fixtures/anthropic/stream-thinking-summarized.sse`                             |
| `0bb15d8` | `src/providers/sse.ts`: the SSE parser                                                                                            |
| `3519320` | `src/core/reply.ts`, `stream-event.ts`, `accumulator.ts`: the reply types, the normalized events and the fold                     |
| `e3b7874` | `src/providers/anthropic/stream.ts`: Anthropic events mapped onto core events; `src/providers/json.ts`; two changes to core types |

The pipeline that works today, in tests only: recorded text → `createSseParser().push` → `toStreamEvents` → `applyStreamEvent` (reduce) → `completeReply`.

The roadmap and design live in [`../architecture.md`](../architecture.md); decisions with alternatives are in [`../adr/`](../adr/).

## How the owner works

The working agreement is in `CLAUDE.md` and was followed all session. Observations beyond it:

- **They want to take part in design decisions.** Each increment's brief raised its open points as a question with two or three concrete options, a code sketch for each, and a recommendation. This session they chose the recommended option all eight times. That is not a reason to stop asking: last session they answered with their own variant.
- **They commit after every increment**, by asking for it, as a single commit. Never commit or push unasked. Commit messages have a subject, a body with bullets, and the co-author line.
- **They ask "where does X go?" about anything that might be silently lost.** Every brief and every report this session had an explicit list of what is dropped. Keep doing that.
- **Increments are meant to stay near 150 lines of source.** Increments 3 and 4 came to about 265 and 215. Both times the overrun was reported first in the summary and the owner committed without comment. My reading is that an honest report matters more to them than the number, but ask before bundling and say so when an estimate was wrong.
- **Live API calls cost them money.** One was made this session, announced beforehand. The plan allows one more, in increment 7. Prefer the recorded fixture.
- **Facts from documentation are checked, not remembered.** Before increment 4 the official streaming guide was read and it changed the design (see below). Do the same before relying on an unverified wire fact.

## Decisions made in conversation that are not in an ADR

From the first session, still in force:

- **Name:** `transparentty`. `-vvv` is a candidate for the maximum-verbosity flag when verbosity levels are designed.
- **No short command yet.** The program is run with `bun run start`.
- **Default model is `claude-opus-5-5`**, chosen by the owner. Override with `TRANSPARENTTY_MODEL`.
- **Thinking summaries are on by default** (`TRANSPARENTTY_THINKING=omitted` turns them off).
- **A polished, customizable, themeable UI is a real goal**, deliberately late. Themes last.
- **`zod` is deferred** to Milestone 5. There are still no runtime dependencies.
- **There is no session-handoff skill, on purpose.** It was considered on 2026-11-11, after the second handoff, and dropped: the procedure is six steps and lives in `CLAUDE.md` under "Ending a session", which is always loaded. Revisit only if the handoff gains a mechanical part, such as a script that gathers the branch state.

Milestone 2 decisions, all taken by the owner on 2026-11-11:

| Question                                    | Decision                                                                                                                                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Where the accumulator lives                 | In `src/core/`, with minimal provider-neutral types now. Roles and history still wait for Milestone 3.                                                                               |
| How the wire observer reports a stream      | One protocol for every response: `requestSent` → `responseStarted` → `responseChunk`\* → `responseEnded`, with `requestFailed` possible at any point. `responseReceived` is removed. |
| How streamed thinking is shown              | Both stream live: thinking to stderr under a `[thinking]` header, indented; the answer to stdout.                                                                                    |
| The non-streaming path                      | Removed in a final clean-up increment, once streaming is proven live.                                                                                                                |
| How the thinking signature travels          | As its own `block_metadata` event carrying opaque `providerMetadata`. A second one for the same block throws.                                                                        |
| Where usage is merged                       | In core. Events carry a `UsageUpdate` (running totals, only the counts reported), and `mergeUsage` overlays later on earlier.                                                        |
| How the end of a reply is modelled          | Two core events: `message_delta` (stop reason if known, plus usage; may repeat) and `message_end` (the end, nothing else).                                                           |
| How a mid-stream provider error is modelled | `ApiError` with `status: undefined`. `ApiError.status` is now `number \| undefined`.                                                                                                 |

One principle runs through the last four: **the adapter's mapping keeps no memory between records, and anything that needs combining is combined in core.** If a later design needs a stateful adapter, that reverses a choice the owner made three times, so raise it.

Worth offering next session: an ADR for the stream event model. The decisions above are significant and are recorded only here and in commit messages.

## Environment facts that cost time

- **A worktree has no `.env`.** The file is gitignored, so it stays in the main checkout. Run anything that needs the key with `bun --env-file=/home/sa0e/Projects/transparentty/.env run <script>`. Bun loads the file; never read or print it. Checking only whether it exists is fine.
- **OpenSnitch runs on this machine** and filters outbound connections per binary. `/usr/bin/bun` is allowed. Symptom of a blocked binary: connections time out while `curl` and Node work. Evidence is in `/var/log/opensnitchd.log`. Never change firewall rules; tell the owner and wait. Any new binary that needs the network will hit this.
- **Toolchain:** Bun 1.4.4, TypeScript 7.0.2, Biome 2.6.6.
- **Biome formats Markdown and reflows TypeScript.** Run `bun run format` after writing any file and before `bun run check`, or lint fails. It rewrites files on disk, so re-read a file before editing it by exact match.
- **`tsconfig.json` now includes `scripts/`**, so scripts are typechecked. `Bun.*` and `process` are allowed there.
- **Strict compiler settings that shape the code:**
  - `noPropertyAccessFromIndexSignature`: read fields of a `Record<string, unknown>` by destructuring, not dot access.
  - `exactOptionalPropertyTypes`: build objects with optional fields using a conditional spread, never by assigning `undefined`.
  - `erasableSyntaxOnly`: no enums and no constructor parameter properties.
  - `noUncheckedIndexedAccess`: indexing an array yields `T | undefined`.
- **The official streaming guide** is at `https://platform.claude.com/docs/en/build-with-claude/streaming.md` and can be fetched. The `claude-api` skill bundles a shorter reference; load it before writing provider code.

## What the live API taught us

Verified with real calls on 2026-11-10 (non-streaming):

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
- Usage is reported twice. `message_start` has the input count and a preliminary output count (6). `message_delta` has the final output count (24) and the thinking share (13).
- The thinking block starts with `"signature": ""`. The real signature arrives in a single `signature_delta` just before `content_block_stop`.
- Deltas split mid-word (`"I'm ke"`, then `"eping it simple here"`).
- `message_delta` also carries `stop_sequence`, `stop_details` and `container`, which we do not model.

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

## Known debts

| Debt                                                                                                              | Planned fix                                                   |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `createSseParser().hasUnfinishedRecord()` has no caller                                                           | Increment 6: report a stream cut off mid-record               |
| `ApiError.status` is optional and nothing reads it                                                                | Milestone 3: retry classification                             |
| `wire.ts` says "(non-streaming)" in its header but now holds pieces the stream uses                               | Increment 8: reshape when the old parser is removed           |
| `architecture.md` still shows the old `StreamEvent` sketch and names `test/fixtures/sse/`                         | Increment 8                                                   |
| `MessagesRequest` has no `stream` field; the recording script adds it with a spread                               | Increment 6                                                   |
| Content streamed into an `unrecognized` block is not kept in the reply                                            | Milestone 5, when tool calls are modelled                     |
| `completeReply` throws when no input or output token count was ever reported                                      | Milestone 4: some OpenAI-compatible endpoints report none     |
| `stopReason` in core is the provider's own string                                                                 | Milestone 4: normalize once the second provider is known      |
| `stop_sequence`, `stop_details`, `container` and other unmodelled fields are dropped, visible only under `--wire` | Later: an ignored-fields report; `stop_details` with refusals |
| `main.ts` hard-codes a 120 second timeout, which will bound the whole stream                                      | Milestone 3: cancellation and retries                         |
| `main.ts` picks thinking and unrecognized blocks out of the response itself                                       | Increment 7: the stream renderer in `ui/`                     |
| The wire view prints and forgets; nothing can be inspected after the fact                                         | Milestone 8: keep exchanges with the session log              |
| `main.ts` has no unit tests; it was verified by running it                                                        | Revisit when it grows                                         |
| `ApiError` has no notion of "retryable" and `retry-after` is not read                                             | Milestone 3                                                   |

## Milestone 2: what is left

The approved plan was written to a file outside the repository, so the remaining part is repeated here. Each increment follows the working agreement: brief, diff, `bun run check` output, stop.

5. **Wire observer: start, chunk, end.** Change the port in `src/core/wire-observer.ts`, the null object, `src/ui/wire-printer.ts`, and how `createMessage` reports (start, one chunk, end). Write `docs/adr/0006-…` recording the decision and closing the first "revisit" item of ADR-0005. Points to raise in the brief:
   - The printer re-indents JSON bodies today. Chunks would print verbatim, so a JSON error body loses its indentation unless the printer treats a lone chunk specially.
   - Whether `responseChunk` carries decoded text as it came off the socket (my assumption) or something else.
6. **`streamMessage` on the client.** `fetch` with `stream: true`, `response.body` through `TextDecoderStream`, then the parser and `toStreamEvents`, returned as `AsyncIterable<StreamEvent>`, reporting each chunk to the observer. Points to raise:
   - Truncation is caught in two places already: `completeReply` rejects a draft without `message_end`, and `hasUnfinishedRecord` says a record was cut. Decide who turns those into a `NetworkError`.
   - An error status still means reading the whole body and throwing `ApiError`, as `createMessage` does.
   - An abort stays an `AbortError` and is reported as `requestFailed`.
   - Tests need a fake `fetch` whose body is a `ReadableStream` delivering the fixture in awkward chunks. `fakeFetch` and `rejection` in `client.test.ts` are the helpers to extend.
7. **Live printing.** `src/ui/stream-renderer.ts` consumes `StreamEvent`s and writes thinking (indented, stderr) and answer text (stdout) as they arrive. `src/main.ts` switches to `streamMessage` and takes stop reason and usage from the accumulated reply. Points to raise:
   - Deltas split mid-word and mid-line, so indentation must track line starts across deltas.
   - `unrecognized` events should be flagged the way `formatUnrecognizedBlock` flags blocks today.
   - A thinking block that stays empty should still print "not returned by the provider".
   - **One live call, announced first.**
8. **Remove the non-streaming path and close the milestone.** Delete `createMessage`, `parseMessagesResponse`, `extractText` and whatever only they used; keep `parseBlock`, `parseUsageUpdate` and `readErrorEnvelope`. Decide what happens to the two JSON fixtures. Update `architecture.md` and these notes.

End-to-end check once increment 7 lands: `bun run start "Say hi in five words"` shows thinking then the answer arriving live; adding `--wire` shows the raw SSE text as it arrives; adding `2>/dev/null` prints the answer alone.
