# ADR-0008: The agent event envelope and the in-memory event log

**Status:** Accepted
**Date:** 2026-11-11
**Deciders:** Project owner

## Context

[ADR-0007](0007-graphical-interface-in-web-technology.md) made every interface a view over one event log, and listed what that asks of the core: one ordered stream, identity, links between events, timing, and events that can cross a process boundary. Before this decision the harness reported its work through two unconnected channels that kept nothing: wire traffic went to a `WireObserver` ([ADR-0005](0005-wire-observer.md), [ADR-0006](0006-wire-observer-streaming.md)), and reply events went from the client straight to the terminal renderer.

The [landscape check](../research/2026-11-11-agent-harness-landscape.md) added a requirement: the features this project aims to differ by (replay, edit-and-resend, a dry-run of permission rules) all read from the log, so it has to hold enough to rebuild a request, not only enough to display one.

ADR-0007 and `architecture.md` also disagreed on one point. The first said every event has a one-line summary; the second said events carry meaning, not presentation.

## Decision

Chosen by the owner:

1. **Events carry facts, not display text.** An event states what happened as data. Each interface writes its own line from it. This settles the disagreement in favour of `architecture.md`; ADR-0007's "one-line summary" is withdrawn.
2. **The `WireObserver` port stays, and a recorder writes its reports into the log.** Adapters keep reporting as before. `createWireRecorder` implements the port and appends one event per report.
3. **An event may name one parent.** The link is a field on the envelope, so an interface can draw the tree without knowing the kinds. A kind that needs another relation adds a named field of its own when it arrives.

Proposed alongside, shown to the owner in the brief and not objected to:

4. **The envelope is `id`, `time` and an optional `parent`**, around a body with a `kind`. It lives in `src/core/agent-event.ts`.
5. **Ids are sequence numbers issued by the log, starting at 1.** Order comes from the id. The log refuses a parent that is not an earlier event.
6. **Time is milliseconds since 1970, read from a clock function passed to the log**, because core may not read the clock.
7. **A reply event wraps a `StreamEvent` whole**: `{ kind: "reply", event }`.
8. **A failure is recorded as an `ErrorDescription`**: name, message, the chain of causes, and for an `ApiError` its status, error type and request id.
9. **A request is stored exactly as it was sent**, body in full, headers already redacted.
10. **One event per report**: every chunk and every delta is its own event, and nothing is merged.
11. **The log's interface is `append`, `since` and `subscribe`**, all synchronous. A listener may not append.
12. **Nothing feeds the log yet outside tests.** `main.ts` is changed in the next increment, when the terminal interface reads from the log.

Added with the second increment of G1, the same day:

13. **The terminal interface prints from the log alone** (`src/ui/terminal-view.ts`). The wire is always recorded; `--wire` decides only whether it is printed.
14. **The wire printer reads events from the log and no longer implements `WireObserver`.** Chosen by the owner over keeping it as an observer beside the recorder, so that what `--wire` prints is exactly what the log holds. The port's implementations are now the silent observer and the recorder.
15. **A reply ends with one of two events: `reply_completed` (stop reason and token counts) or `reply_failed` (an error description).** The owner chose to add these in the second increment and not later. Until there is an agent loop, `main.ts` appends them.
16. **A reply event is appended before it is folded into the reply**, so an event that breaks the fold is on the record.

## Options considered

What an event carries for display:

| Option                     | For                                                              | Against                                                       |
| -------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------- |
| **Facts only**             | Core never formats text; each interface words things its own way | Every new kind costs a line of code in both interfaces        |
| A summary in the event     | An interface can show any event without knowing its kind         | Wording lives in core, and both interfaces show the same text |
| Facts, summary as fallback | An old GUI still shows new kinds                                 | Two things to keep in step for every kind                     |

How wire traffic reaches the log:

| Option                            | For                                                                 | Against                                                         |
| --------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------- |
| **Keep the port, add a recorder** | ADR-0005 and ADR-0006 stay valid; adapters do not know the envelope | One more piece between adapter and log                          |
| The log replaces the port         | One mechanism fewer                                                 | Every adapter knows the event envelope; two ADRs are superseded |

How one event points at another:

| Option                | For                                       | Against                                                               |
| --------------------- | ----------------------------------------- | --------------------------------------------------------------------- |
| **One parent id**     | A tree any interface can draw generically | Other relations, such as a retry and what it retries, need more later |
| Named fields per kind | Each reference has a precise name         | An interface must know every kind to follow a link                    |
| A list of typed links | Most general                              | The most to write and read for the few relations that exist           |

## Trade-off analysis

Facts-only costs a little code per kind in each interface and buys a core that never words anything, which is the same line the project already draws for colours and layout. The fallback option protects an old GUI from new kinds; with one developer and both programs in one repository, that risk is small.

Keeping the port means the pairing of reports by object identity, which ADR-0007 named as a problem, is not removed but contained: it stays inside the process, and the recorder turns it into ids before anything leaves.

A sequence number as the id makes order explicit and gives a later protocol its resync request for free ("everything after 41"). The cost is that an id means something only within one log; a reference across sessions will need the session beside it.

One event per chunk and per delta makes the log long: a real reply is hundreds to thousands of events. That is accepted because the log is the record that replay will read, and merging would lose when each piece arrived.

## Consequences

- The core has one record both channels can feed, and it is covered by a test that every event survives a trip through JSON unchanged.
- **Reply events are not linked to the exchange that produced them.** They are related by order only. Linking them needs the observer to be given per call instead of per client. _Changed by [ADR-0014](0014-a-model-call-is-an-event-and-the-log-is-a-tree-under-it.md): the observer is given per call, and a reply's events and its requests name the same model call._
- **The log grows without limit.** From Milestone 3 each request repeats the whole history, so stored request bodies grow with the square of the number of turns.
- **An error's stack and an `ApiError`'s body are not in the description.** The body is in the log as the chunks of the response.
- A listener that throws passes its error to whoever appended; the event is already recorded.
- Durations are differences of wall-clock times and are wrong if the system clock is adjusted in between.
- A resend of a stored request has to add the credential back from configuration, since the stored headers are redacted.
- Every new kind of event needs a line in the terminal interface and a rendering in the GUI. The terminal view's `switch` fails the typecheck until a new kind has its case.
- `reply_completed` does not repeat the reply's content, id or model; those are in the `reply` events before it. An interface that wants the assembled reply folds them itself.
- A failure that is not one of the expected kinds (a bug, or the stopgap timeout) is recorded and printed as `reply_failed`, and then still ends the program with its stack trace.

## Revisit when

- Retries arrive (Milestone 3): give the observer per call, link reply events and exchanges to the model call they serve, and add the relation from a retry to what it retries. _The relation is the `after` field of `retry_scheduled`, [ADR-0016](0016-a-call-is-tried-again-only-before-its-reply-starts.md)._ _The first two are done in [ADR-0014](0014-a-model-call-is-an-event-and-the-log-is-a-tree-under-it.md); the relation from a retry waits for retry._
- Sessions are persisted (Milestone 8): decide what bounds the log, whether repeated request bodies are stored once, and how an id is qualified across sessions. _Planned in [ADR-0027](0027-a-session-is-the-event-log-on-disk-resumed-by-appending.md) on 2026-11-15: nothing bounds it and every body is kept whole, by the owner's choice, revisited if files grow too large; an id is qualified by the session's own id._
- The local protocol is built: confirm that `since` and `subscribe` are enough for a client that reconnects. _Confirmed in [ADR-0009](0009-local-protocol-and-its-security-boundary.md) for one run of the agent; a client that reconnects after a restart needs the log to have an identity._
- A listener needs to append: replace the refusal with queued delivery.
