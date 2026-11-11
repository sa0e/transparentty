# ADR-0006: The wire observer reports a response as start, chunks and end

**Status:** Accepted
**Date:** 2026-11-11
**Deciders:** Project owner

## Context

[ADR-0005](0005-wire-observer.md) gave adapters a `WireObserver` to report HTTP traffic to, and reported each response once, with its complete body. Its first "revisit" item was streaming: a server-sent event stream has no complete body until it ends, and the point of watching it is to see it arrive. Milestone 2 makes the Anthropic call a stream, so the port has to change before the streaming client is written.

## Decision

1. **One protocol for every response.** An exchange is reported as `requestSent` → `responseStarted` → `responseChunk`\* → `responseEnded`. `requestFailed` can come at any point after `requestSent`, in place of whatever would have followed, so every exchange ends with exactly one of `responseEnded` or `requestFailed`. `responseReceived` and the `WireResponse` type are removed.
2. **A buffered response is a stream with one chunk.** The non-streaming call reports through the same methods: the whole body as a single chunk, or no chunk when the body is empty. An observer has one code path.
3. **A chunk is decoded text.** `responseChunk` carries the text `fetch` delivers after content decoding and UTF-8 decoding. It is never empty.
4. **The printer chooses by content type.** `ui/wire-printer.ts` prints a `text/event-stream` body as each chunk arrives, exactly as received. Any other body is kept until `responseEnded` and printed as before, with JSON re-indented. Status and headers are printed at `responseStarted` in both cases.
5. **A failure after the start keeps what arrived.** `requestFailed` after `responseStarted` does not retract chunks already reported. The printer prints any body it was keeping, as received, and then says the response was cut off.

## Options considered

How the port reports a body that arrives over time:

| Option                             | For                                                            | Against                                                                                                 |
| ---------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Keep `responseReceived`, add chunk | Smallest change; buffered callers untouched                    | Two ways to learn a body; every observer handles both                                                   |
| **Start, chunk, end for all**      | One path for observers; headers are visible before a slow body | A buffered body costs three calls instead of one; observers that want it whole must join chunks         |
| Report parsed SSE records          | Readable without a parser                                      | No longer the wire: it shows what our parser made of it, which is the thing a wire view exists to check |

What a chunk carries:

| Option           | For                                             | Against                                                                                                                        |
| ---------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **Decoded text** | Observers stay simple; the adapter decodes once | Not the literal bytes                                                                                                          |
| Raw bytes        | One step closer to the wire                     | Every observer decodes and must handle a character split across chunks; still not the bytes on the wire, which were compressed |

How the printer treats bodies:

| Option                     | For                                                                            | Against                                            |
| -------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------- |
| Always print as it arrives | Simplest; closest to the wire                                                  | A JSON error body becomes one long unindented line |
| Always keep until the end  | Smallest change                                                                | A stream shows only after it has finished          |
| **By content type**        | Streams are live, JSON stays readable; the rule comes from the response itself | The printer keeps state per response               |

## Consequences

- `--wire` can show a stream while it runs. Until the streaming client lands (the next increment) the only producer is the buffered call, so the visible change today is that status and headers print before the body has been read.
- No observer is handed a complete body. One that needs it joins the chunks between `responseStarted` and `responseEnded`.
- A body that breaks off mid-read is now reported as started and then failed, where before it was indistinguishable from a connection that never answered.
- An event stream is printed verbatim, including the padding the API puts inside `data:` lines. It is not re-indented.
- Chunk boundaries belong to the reader, not the network: they say nothing about packets. No timing is reported either.
- The limits recorded in ADR-0005 still hold: bodies are shown after TLS and content decoding, and redaction covers headers only.

## Revisit when

- Something needs to know when each chunk arrived (latency to first token, stalls): add timestamps to the reports.
- A provider streams in a format whose content type is not `text/event-stream` (newline-delimited JSON, for example): the printer's rule needs a second case.
- The remaining items in ADR-0005: traces that outlive the session, and more than one observer at a time.
