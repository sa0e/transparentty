# ADR-0017: A call that goes silent is ended as a failure

**Status:** Accepted
**Date:** 2026-11-12
**Deciders:** Project owner

## Context

[ADR-0015](0015-a-turn-owns-its-stop-and-a-cancelled-reply-is-its-own-outcome.md) removed the fixed timeout of 120 seconds, which bounded a whole stream and so would have cut a long reply. Since then nothing bounded a stalled connection: a call that hung waited until a person stopped it, and in a script nobody does. The owner placed a timeout that counts silence as increment 6b, after retry ([ADR-0016](0016-a-call-is-tried-again-only-before-its-reply-starts.md)).

What was checked before the design:

- In this harness a `ping` record becomes no reply event. `src/providers/anthropic/stream.ts` maps it to nothing, and it shows only on the wire. Silence on the wire and silence in the reply are therefore different things.
- The provider's pages give no number. The streaming guide says a stream "might also include any number of `ping` events", with no interval. The errors page says "Some networks might drop idle connections after a variable period of time". Neither states a timeout for a stream. Read on 2026-11-12 through a fetch tool; the last quarter of the streaming page came as a summary, not verbatim.
- The reference bundled with the `claude-api` skill says of test runners: "A hung streaming connection can emit keepalives indefinitely, defeating any inactivity-based timer". We have not seen that happen.
- `AbortSignal.any` works in Bun 1.4.4, and `fetch` there rejects with the reason a signal was set off with.

## Decision

Decided by the owner:

1. **Silence means nothing on the wire.** The count starts again whenever any bytes arrive, a keep-alive included. A reply that is slow but alive is never ended. A stream that sends keep-alives and nothing else is alive by this rule, and only a person stops it.
2. **The limit is 60 seconds, the same before the first byte and in the middle of a reply, and it is a setting.** `TRANSPARENTTY_SILENCE_SECONDS` changes it, and 0 switches it off.
3. **A call ended for silence is tried again like a dropped connection:** before its reply has started, up to the three attempts of ADR-0016; after, it is final and what arrived is kept.
4. **The log records it as a failure with its own name.** The reply ends as `reply_failed` with an error named `SilenceError`, whose message gives the limit. There is no new kind of event and no new outcome.

Shown in the brief and not objected to:

5. **Each attempt has a watch** (`src/core/silence.ts`). It ends the attempt through a switch of its own, joined with the turn's switch by `AbortSignal.any`, so the turn can tell its two ways of ending a call apart.
6. **The turn knows by its own watch that a call was ended for silence,** as it knows a cancellation by its own switch. Whatever the ended call threw, the failure is the `SilenceError`.
7. **Core is handed a clock for this,** beside the wait from increment 6. `main.ts` passes `Date.now`, as it does for the event log.
8. **Nothing is sent to the provider.** The connection is closed, as for a cancel.
9. **During a wait between attempts the Conversation panel says "Waiting to try again…"** in place of "Arriving…".

How it was carried out, reported after the code and not discussed before it:

10. **The watch wraps the call's wire observer** and counts the start of a response and each piece of its body as an arrival. Sending a request is not one.
11. **A piece of the reply also counts as an arrival,** so a provider whose traffic is not reported is not ended while it is replying.
12. **The watch sleeps until the limit would be reached and then looks at the clock again,** so there is one timer per quiet stretch, not one per piece.
13. **The count starts again with every attempt.** While the turn waits between two attempts nothing is watched.
14. **The setting takes whole or decimal seconds.** Anything else stops the program at start-up with exit code 2.
15. **`SilenceError` is a failed call for the program's exit code,** 1, not a bug.

## Options considered

What counts as silence:

| Option                  | For                                               | Against                                                                                    |
| ----------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| **Nothing on the wire** | Never ends a reply that is slow but alive         | A stream that only sends keep-alives is not caught                                         |
| Nothing of the reply    | Also catches a stream that only sends keep-alives | A model that thinks for longer than the limit with nothing to show would be ended, wrongly |

The limit:

| Option                   | For                                                                  | Against                                 |
| ------------------------ | -------------------------------------------------------------------- | --------------------------------------- |
| **60 s, with a setting** | A slow provider can be given longer; the proof can use a short limit | One more variable to document and test  |
| 60 s, fixed              | Nothing to configure                                                 | A slow provider needs a code change     |
| 120 s, fixed             | More room for a slow first byte                                      | Six minutes to fail with three attempts |

The record:

| Option                          | For                                                              | Against                                       |
| ------------------------------- | ---------------------------------------------------------------- | --------------------------------------------- |
| **A failure with its own name** | No reader changes; something did go wrong, so "failed" is honest | What happened is read from an error's name    |
| An outcome of its own           | The kind says what happened                                      | A fourth outcome for every reader of outcomes |

## Trade-off analysis

The owner chose the recommended option each time. Counting on the wire is the cautious rule: it can leave a hung stream running, and it cannot end a healthy one. The other rule fails the other way, and with thinking set to omitted a long stretch of nothing but keep-alives is normal.

Sixty seconds is my judgement. No documentation gives a number, and we have one recording, in which the first byte came within two seconds. The setting exists because the number may be wrong for someone, and because a provider that loads a model before its first byte will need longer.

Trying again after a silence costs time when the provider stays silent: three limits and two waits, about three minutes at the default, before the failure. A person watching sees Retrying and can stop it.

## Consequences

- A call that stalls now ends by itself, after the limit.
- A prompt against a provider that accepts connections and never answers takes about three minutes to fail.
- The turn has a second switch per attempt, and core takes a clock.
- `main.ts` builds one wait and hands it to both retry and the watch.
- The program has one more setting, documented in `.env.example`.
- Tests have a shared fake clock, `test/fixtures/fake-clock.ts`, the first test helper there that is code.
- **Not caught:** a stream that keeps sending keep-alives and nothing else.
- **Not shown:** how long a call has been quiet. The page has no clock of its own.

## Revisit when

- A hung stream that only sends keep-alives is seen: add a second, much longer limit on silence in the reply, or a ceiling on the whole call.
- The second provider arrives (Milestone 4): a limit per provider, since a local model may be slow to its first byte.
- Tools arrive (Milestone 5): a running tool is not a model call and needs a limit of its own.
- The page gets a clock: show how long the call has been quiet.
