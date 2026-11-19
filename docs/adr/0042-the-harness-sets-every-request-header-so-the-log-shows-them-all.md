# ADR-0042: The harness sets every request header, so the log shows them all

**Status:** Accepted
**Date:** 2026-11-19
**Deciders:** Project owner

## Context

The wire observer ([ADR-0005](0005-wire-observer.md)) reports the headers a client hands to `fetch`. Milestone 12's live comparison found that the runtime's `fetch` adds more beneath, which no observer sees. [ADR-0041](0041-anthropic-is-reached-through-the-official-sdk-alone.md), decision 5, made closing that gap an increment of its own.

Measured on loopback on 2026-11-19 with Bun 1.4.4, using a raw socket that kept each request's head byte for byte:

- **Six headers are added to a request that lacks them:** `host` (from the URL), `connection: keep-alive`, `user-agent: Bun/1.4.4`, `accept: */*`, `accept-encoding: gzip, deflate, br, zstd` and, with a body, `content-length`.
  - The OpenAI-compatible client set two headers, so the runtime added all six.
  - The SDK sets its own `user-agent` and `accept`, so the runtime added four.
- **Bun keeps a value it is given for each of the six, and then adds nothing.** No header was sent twice.
- **With `accept-encoding` set by the caller, `fetch` still decodes gzip, deflate, br and zstd.** The decoded body is what the observer reports, as ADR-0005 records.
- **Over TLS it is the same HTTP/1.1 head.** A loopback TLS server offered HTTP/2 first, and Bun offered only `http/1.1`.
- **Names go out in other capitals and another order than the log shows them.** For example, the wire has `Content-Type` where the log has `content-type`. Neither capitals nor order mean anything in HTTP/1.1.
- **Bun also reads `HTTP_PROXY` by itself.** It then sends through that proxy and adds `Proxy-Connection`. This changes where a request goes, not what it carries, and is left for later.

## Decision

The owner's, from the brief:

1. **The harness sets each of the six headers itself, before it reports the request and sends it** (recommended). The runtime is left nothing to add, so what the log shows is what was sent. A value the caller set is kept, such as the SDK's `user-agent`. This was chosen over reporting a table of the runtime's habits without setting them, and over a note in the Inspector.
2. **The OpenAI-compatible endpoint is told who is calling** (against keeping Bun's values):
   - `user-agent` is `transparentty/<version>`, from `package.json` and given by `main.ts`;
   - `accept` is `text/event-stream` for a streamed reply and `application/json` for the model list.

   Anthropic's requests keep the SDK's own `Anthropic/JS 1.5.0` and `accept`, as ADR-0041, decision 3, has it.
3. **`accept-encoding` stays the runtime's value, `gzip, deflate, br, zstd`** (recommended). Replies still arrive compressed, as 8 of the live comparison's 10 did. Asking for `identity` would have made the shown body the bytes that crossed the wire, at the cost of larger replies.
4. **The proxy is a debt for later** (recommended).

Mine:

5. **One function, `sentHeaders` in `src/providers/sent-headers.ts`, fills in what is missing.** Both senders call it: the observing `fetch` the SDK sends through, and the shared sender of the OpenAI-compatible endpoint (`sse-stream.ts`). `content-length` is counted in UTF-8 bytes. For a body that is not text, which no client sends today, it is left to the runtime.
6. **The contract suite checks for every adapter that the log reports exactly the headers `fetch` was handed, credentials aside, the six among them.**
7. **`scripts/check-sent-headers.ts` is the proof the tests cannot give, since they open no socket.** It sends both adapters' two kinds of request to a loopback socket and sets each head against the log. It exits with 1 on any difference, so it can be run again after the runtime or the SDK is updated.

## Options considered

| Option                               | For                                                                                     | Against                                                                                                |
| ------------------------------------ | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **Set them ourselves** (recommended) | The log shows what was set, and the runtime adds nothing; one function for both senders | It holds only while the runtime keeps these habits, so it needs a check that can be run again          |
| Report them, unsent                  | Requests stay untouched                                                                 | The log would state headers it never saw, from a table for one version of Bun that goes wrong silently |
| A note in the Inspector              | A few lines                                                                             | Names the gap without closing it                                                                       |
| HTTP by hand over `node:http`        | Every byte the harness's own                                                            | Gives up `fetch`, which the SDK needs; far past one increment                                          |

## Consequences

- Every request in the log carries its whole set of headers. For the OpenAI-compatible endpoint that is eight on a streamed reply, against two before; for the SDK, 17, against 13.
- An OpenAI-compatible server now sees `transparentty/0.0.0` and the type it is asked for, where it saw `Bun/1.4.4` and `*/*`.
- What goes out is still not shown byte for byte: the log has the names in small letters and in alphabetical order, and the wire has them in the runtime's own capitals and order.
- An update of Bun or of the SDK can add a header beneath the log again. `scripts/check-sent-headers.ts` finds it.
- A proxy named in `HTTP_PROXY` is still used without the log saying so.

## Revisit when

- The check script finds a header the log does not show.
- The harness should say where a request went when a proxy carries it (the debt above).
- The harness runs on a runtime other than Bun, whose `fetch` may add or forbid other headers.
