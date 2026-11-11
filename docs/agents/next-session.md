# Handoff notes for the next session

Written 2026-11-10 at the end of the first working session. Read this before starting Milestone 2. It records what is not obvious from the code, the ADRs or the git history. When a note here stops being true, fix or delete it.

## Where things stand

- Milestones 0 and 1 are complete, committed and pushed to the private repo `sa0e/transparentty` (`main`). 67 tests pass with `bun run check`.
- The program makes one non-streaming request to the Anthropic Messages API and prints the reply. Try it: `bun run start "Say hi in five words"`, and add `--wire` to see the raw exchange.
- The project was renamed from `harness` to `transparentty` late in the session. The local folder may still be called `harness`; the owner planned to rename it between sessions.
- Next up: Milestone 2, streaming. Nothing of it exists yet.

The roadmap and design live in [`../architecture.md`](../architecture.md); decisions with alternatives are in [`../adr/`](../adr/).

## How the owner works

The working agreement is in `CLAUDE.md` and was followed all session. Observations beyond it:

- **They want to take part in design decisions.** Offering two or three concrete options with a recommendation worked well. They sometimes answer with their own variant (the optional observer with a null-object default was their idea), so treat the options as a starting point.
- **They commit after every increment**, by asking for it. Never commit or push unasked.
- **They ask "where does X go?" about anything that might be silently lost.** Thinking tokens and unmodelled response fields both prompted follow-up work. When something is dropped, ignored or deferred, say so explicitly.
- **Increments are meant to stay near 150 lines of source.** One went to about 200 and was flagged; ask before bundling.
- **Live API calls cost them money.** So far each one was announced beforehand and cost a fraction of a cent. Keep announcing them, and prefer recorded fixtures.

## Decisions made in conversation that are not in an ADR

- **Name:** `transparentty` (transparency, in a TTY). Checked free on npm, the AUR, Arch repos and GitHub on 2026-11-10. `vvv` was the other favourite but is taken on npm; `-vvv` is a candidate for the maximum-verbosity flag when verbosity levels are designed.
- **No short command yet.** The program is run with `bun run start`. An installed command name is undecided.
- **Default model is `claude-opus-5-5`**, chosen by the owner over cheaper options. Override with `TRANSPARENTTY_MODEL`.
- **Thinking summaries are on by default** (`TRANSPARENTTY_THINKING=omitted` turns them off).
- **A polished, customizable, themeable UI is a real goal**, deliberately late. Themes last. See "User interface" in the architecture doc.
- **`zod` is deferred** to Milestone 5, when tools first need schemas. There are currently no runtime dependencies.
- **A `session-handoff` skill is deferred by one session.** The owner chose to wait until a second handoff exists, so the skill is written from two real examples. At the end of the next session, update this file by hand, then offer to turn the procedure into `.claude/skills/session-handoff/SKILL.md`.

## Environment facts that cost time

- **OpenSnitch runs on this machine** and filters outbound connections per binary. The first `bun add` hung at "Resolving dependencies" because a deny rule for `/usr/bin/bun` had been created; the owner then allowed it. Symptom of a blocked binary: connections time out while `curl` and Node work. Evidence is in `/var/log/opensnitchd.log`. Never change firewall rules; tell the owner and wait. Any new binary that needs the network (an MCP server, a different runtime) will hit this.
- **Toolchain:** Bun 1.4.4, TypeScript 7.0.2, Biome 2.6.6.
- **Biome formats Markdown**, including table alignment. Run `bun run format` after editing any `.md` file or `bun run lint` fails.
- **The API key is in the owner's `.env`.** Never read or print that file. Checking only whether the variable is set is fine.
- **Strict compiler settings that shape the code:**
  - `noPropertyAccessFromIndexSignature`: read fields of a `Record<string, unknown>` by destructuring, not dot access.
  - `exactOptionalPropertyTypes`: build objects with optional fields using a conditional spread, never by assigning `undefined`.
  - `erasableSyntaxOnly`: no enums and no constructor parameter properties.
  - `noUncheckedIndexedAccess`: indexing an array yields `T | undefined`.

## What the live API taught us

Verified with real calls on 2026-11-10:

- Requests need `x-api-key`, `anthropic-version: 2026-10-21` and `content-type`.
- A response contains a `thinking` block before the text even when no thinking setting is sent. Its text is empty and it carries a `signature`.
- Sending `thinking: {"type": "adaptive", "display": "summarized"}` fills that block with a readable summary.
- `usage.output_tokens` includes thinking; the share is in `usage.output_tokens_details.thinking_tokens`.
- The body arrives Brotli-compressed and is decoded by `fetch` before our code sees it.
- Response headers include rate-limit counters and account identifiers (workspace ID). Never commit headers; fixtures record bodies only, with the message `id` and thinking `signature` replaced by placeholders.

Taken from the API reference and not yet verified by us:

- On API version `2026-10-21`, sending `temperature`, `top_p` or `top_k` returns a 400.
- Thinking blocks must be sent back unchanged, signature included, when history is replayed. This is why history is append-only, and it matters from Milestone 3.
- Current models reject a forced `tool_choice` (`any` or a named tool). Relevant in Milestone 5.
- A response can stop with `refusal` or `pause_turn`; neither is handled beyond printing the stop reason.

The `claude-api` skill bundles the API reference used this session (raw HTTP examples, streaming event list, error codes). Load it before writing provider code.

## Known debts

| Debt                                                                                        | Planned fix                                                |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `main.ts` hard-codes a 120 second request timeout                                           | Milestone 3: cancellation and retries                      |
| `main.ts` picks thinking and unrecognized blocks out of the response itself                 | Milestone 3: move into `ui/` once canonical messages exist |
| `isRecord` is duplicated in `wire.ts` and `client.ts`                                       | Extract on the next use                                    |
| Response fields the parser does not model (for example `service_tier`) are dropped silently | Later: an ignored-fields report from the parser            |
| The wire view prints and forgets; nothing can be inspected after the fact                   | Milestone 8: keep exchanges with the session log           |
| `main.ts` has no unit tests; it was verified by running it                                  | Revisit when it grows                                      |
| `ApiError` has no notion of "retryable" and `retry-after` is not read                       | Milestone 3                                                |

## Milestone 2: streaming

Goal: the same call, with the reply and the thinking summary appearing piece by piece.

What is known about the wire, from the API reference (not yet verified by us): add `"stream": true` to the request, and the response is a server-sent event stream.

```
event: message_start        data: {"type":"message_start","message":{...}}
event: content_block_start  data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}
event: content_block_delta  data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello"}}
event: content_block_stop   data: {"type":"content_block_stop","index":0}
event: message_delta        data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":12}}
event: message_stop         data: {"type":"message_stop"}
```

Delta types to expect: `text_delta`, `thinking_delta`, `signature_delta`, and later `input_json_delta` for tool input. `ping` events and a mid-stream `error` event can also appear.

A suggested split into increments, to be confirmed with the owner:

1. **SSE parser** (`src/providers/sse.ts`, shared by both providers): text chunks in, `{event, data}` records out. Pure, with tests for chunks split mid-line, multi-line `data:`, comment lines and CRLF.
2. **A recorded stream fixture** from one live call, saved as raw text.
3. **Normalized `StreamEvent`s** in `core/` and the Anthropic mapping onto them.
4. **The accumulator**: a reducer that folds stream events into a complete response.
5. **`streamMessage` on the client and live printing** in `main.ts`.

Design questions to raise before coding, since the owner will want a say:

- **How the wire observer reports a streamed body.** Today it reports one complete body. This is the first "revisit" item in ADR-0005. Options include a per-chunk method, or start/chunk/end methods.
- **What the accumulator produces.** The architecture doc says canonical messages arrive in Milestone 3, but the accumulator needs something to build. Either introduce a minimal canonical content-block type now or accumulate into the existing wire response type.
- **How streamed thinking is shown** alongside streamed answer text, given both currently go to different streams (stderr and stdout).
- **Whether to keep the non-streaming path** once streaming works.
