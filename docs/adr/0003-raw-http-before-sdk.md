# ADR-0003: Hand-written HTTP and SSE first, official SDK later

**Status:** Accepted, amended by [ADR-0041](0041-anthropic-is-reached-through-the-official-sdk-alone.md) (Anthropic is reached through the official SDK alone; hand-written HTTP and SSE remain for the OpenAI-compatible endpoint)
**Date:** 2026-11-10
**Deciders:** Project owner

## Context

Both vendors publish TypeScript SDKs that handle requests, streaming, retries and types. For production code the SDK is the right default: less code to own and fewer edge cases to get wrong. This project's goal is different. Streaming and tool-call assembly are the part of a harness people most often treat as magic, and an SDK is precisely the layer that hides them.

## Decision

Implement the provider adapters directly on `fetch`:

- a shared SSE parser (bytes to `{event, data}` records),
- a small HTTP wrapper with retry, backoff and cancellation,
- per-provider request building and stream-event mapping.

In Milestone 12, add a second Anthropic adapter backed by `@anthropic-ai/sdk` behind the same `Provider` port and run the same contract suite against both. _Designed on 2026-11-18 in [ADR-0040](0040-a-second-anthropic-adapter-on-the-official-sdk-behind-the-same-port.md): a provider of its own, `anthropic-sdk`, sharing the request body and the event mapping, sending through the harness's observing `fetch` with its own retries off. Reviewed on 2026-11-19 in [ADR-0041](0041-anthropic-is-reached-through-the-official-sdk-alone.md): the port expressed everything and the two agreed live; by the owner's choice the SDK became Anthropic's only client, the hand-written HTTP client removed._

## Options considered

| Option                       | For                                                                                       | Against                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Official SDKs from the start | Least code; vendor-maintained types and retry logic                                       | The wire protocol stays invisible; two SDKs with two idioms to reconcile |
| Raw HTTP and SSE permanently | Maximum understanding, zero dependencies                                                  | We own every API change indefinitely, with no cross-check                |
| **Raw first, SDK later**     | Learn the protocol, then test whether the abstraction survives a different implementation | Some code is written twice                                               |

## Trade-off analysis

Roughly 150 to 250 lines of parsing and mapping code is a small price for seeing the protocol. The real risk of hand-rolling is silent incorrectness on edge cases: SSE lines split across chunks, multi-line `data:` fields, tool-input JSON arriving in fragments, error events mid-stream, `retry-after` handling. Recorded-fixture tests address that directly, and the later SDK adapter gives an independent implementation to compare against.

## Consequences

- No runtime dependency is needed to talk to either provider.
- We must track API changes ourselves. Known at the time of writing: Anthropic requests send `anthropic-version: 2026-10-21`, and on that version `temperature`, `top_p` and `top_k` are rejected.
- Fixture files become a maintained asset; each new wire feature needs a recorded example.
- The Milestone 12 swap doubles as a review of [ADR-0002](0002-ports-and-adapters-with-canonical-messages.md): anything the SDK adapter cannot express through the port is a flaw in the port.
- Owning the wire layer serves the project's [transparency principle](../architecture.md#guiding-principle-transparency): every byte sent and received passes through our code, so showing it to the user takes an observer in our HTTP layer, not access to a dependency's internals.
- The SDK-backed adapter must offer the same visibility. If it cannot show the exact request and raw response, that counts against making it the default.

## Revisit when

- Maintaining the raw client costs more than it teaches.
- A feature we want (for example a vendor's server-side tool or beta header flow) is substantially easier through the SDK.
