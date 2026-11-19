# ADR-0005: Wire observer for HTTP transparency

**Status:** Accepted, amended by [ADR-0006](0006-wire-observer-streaming.md) (how a response is reported) and [ADR-0008](0008-agent-event-envelope-and-event-log.md) (the printer in decision 4 now reads from the event log and no longer implements the port) and [ADR-0042](0042-the-harness-sets-every-request-header-so-the-log-shows-them-all.md) (the headers reported are all those sent: the harness sets those the runtime's `fetch` would add)
**Date:** 2026-11-10
**Deciders:** Project owner

## Context

The project's guiding principle is that the user can see anything the harness does on their behalf ([architecture](../architecture.md#guiding-principle-transparency)). The first thing worth seeing is the HTTP traffic with the model provider: the exact request, and the response as received. This needs a mechanism that works for every provider adapter, costs nothing when nobody is looking, and can never leak a credential.

## Decision

1. **A `WireObserver` port in `core/`.** Each adapter reports every HTTP exchange to it: `requestSent`, followed by exactly one of `responseReceived` or `requestFailed`. The same request object is passed to both calls so an observer can pair them by identity.
2. **Optional, with a null-object default.** The observer is an optional constructor option. When omitted, the adapter uses `silentWireObserver`, whose methods do nothing. Callers who do not care pass nothing; reporting code inside the adapter never checks for absence.
3. **Redaction in one place.** `redactHeaders` decides which headers carry credentials. Adapters pass request and response headers through it before reporting, so an observer never holds a secret.
4. **Presentation is a separate adapter.** `ui/wire-printer.ts` implements the port and formats exchanges as text. The CLI attaches it behind `--wire` and sends it to stderr, keeping stdout for the model's reply.

## Options considered

| Option                            | For                                                                                                             | Against                                                                                      |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Decorate the injected fetch       | Adapters stay unaware; coverage is structural, since anything using the wrapped fetch is observed               | Sees only HTTP; cannot report what the adapter knows (parsed events, which step failed)      |
| **Observer in the adapter**       | The adapter decides what is worth reporting, which matters for streaming; a proper port shared by all providers | Each adapter must remember to report; coverage depends on discipline unless tests enforce it |
| Return the exchange to the caller | No callbacks; simplest data flow                                                                                | Failed calls must attach the exchange to an error; fits streaming poorly                     |

For the "optional" part: an optional field alone forces a `?.` at every report site, and a missed one fails only when nobody is observing. A required observer alone burdens every caller and test. The optional option plus a null object gives the convenience of the first and the uniformity of the second.

## Trade-off analysis

The observer-in-adapter design gives up automatic coverage in exchange for richer reporting. That gap is closed with tests rather than structure: the provider contract suite (Milestone 4) will assert that every adapter reports its exchanges and that no credential reaches the observer. The Anthropic adapter already has both tests.

## Consequences

- Seeing the wire is one flag away, and adding another consumer (a trace file, a UI panel) means writing another observer, not changing adapters.
- Error responses are reported in full before the adapter throws, and cancelled calls are reported as failures, so no exchange ends off the record.
- What the observer receives is the body after TLS and content decoding, not the literal bytes: the first live response arrived Brotli-compressed and was decoded by `fetch` before the adapter saw it. The printer additionally re-indents JSON for reading.
- Redaction covers headers only. Request and response bodies are shown as they are, including anything sensitive the user or a tool put in a prompt.
- Response headers include account identifiers (workspace and organization IDs). They are not credentials and are shown, but must be stripped from anything committed, such as test fixtures.
- Bodies are reported whole, which assumes they are fully buffered.
- ~~The headers reported are those the adapter sets; the runtime's `fetch` adds more beneath.~~ Found by Milestone 12's live comparison and closed by [ADR-0042](0042-the-harness-sets-every-request-header-so-the-log-shows-them-all.md): the harness sets them itself.

## Revisit when

- ~~Streaming arrives in Milestone 2: a response body will arrive in pieces over time, so the port needs a way to report chunks or events.~~ Done in [ADR-0006](0006-wire-observer-streaming.md).
- Traces need to outlive the terminal session (a trace file, retention, size limits).
- A second observer is needed at the same time as the printer; the adapter currently takes exactly one.
