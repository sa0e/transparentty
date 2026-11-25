# ADR-0016: A call is tried again only before its reply starts, and every wait is an event

**Status:** Accepted
**Date:** 2026-11-12
**Deciders:** Project owner

## Context

Some failures of a model call pass on their own: the provider is overloaded, a rate limit was hit, a connection was refused. Until this increment each of them ended the turn, and the user sent the prompt again by hand.

`CLAUDE.md` asks for retry to be hand-written and for every retry to be observable. [ADR-0008](0008-agent-event-envelope-and-event-log.md) expects a relation from a retry to what it retries. [ADR-0014](0014-a-model-call-is-an-event-and-the-log-is-a-tree-under-it.md) already records one `wire_request_sent` per attempt under the model call, and relies on a rule it calls planned: a request is retried only while no event of its reply has been handed on. [ADR-0015](0015-a-turn-owns-its-stop-and-a-cancelled-reply-is-its-own-outcome.md) requires that a turn which is waiting between two attempts stops at once when asked.

What the provider says is worth another try was read on 2026-11-12 in the reference bundled with the `claude-api` skill: 429, 500 and 529, and its SDKs retry 429 and every 5xx twice by default with a growing wait. A 429 carries `retry-after` in seconds. None of this was tried against the live API; a 429 or a 529 cannot be provoked.

## Decision

Decided by the owner:

1. **A call is tried again only before its reply starts.** Once one event of the reply is in the log, a failure is final: the reply ends as `reply_failed` with what arrived, and the user sends again. The log keeps one reply per call.
2. **The policy is the SDKs' default, fixed in code:** three attempts in all. The waits are about one second and then two, each shortened at random by up to a quarter. When the provider names a wait, that wait is used exactly, up to 60 seconds; asked to wait longer, the call fails at once and the failure says how long was asked for.
3. **A timeout that counts silence is the next increment, 6b, not this one.** Until then a stalled connection waits for a person.
4. **The page shows a line and a status word.** The Conversation panel has a line for each attempt that failed, saying why and when the next one starts. The bar says Retrying in place of Working during a wait. The terminal prints the same line.

Shown in the brief and not objected to:

5. **One event, `retry_scheduled`,** recorded under the model call before the wait begins. It carries the number of the attempt to come, the most attempts, the wait, who chose the wait, why the attempt before failed, and in `after` the `wire_request_sent` event of that attempt. `after` is the relation ADR-0008 asked for.
6. **Three parts decide three things.** The adapter says whether an error is worth another try and how long the provider asked to wait (`retryable` and `retryAfterMs` on `ApiError`). Core holds the policy (`retry.ts`, a pure function) and the loop (`turn.ts`). `main.ts` hands in the wait, a timer the turn's signal ends, because core does not read the clock.
7. **What is tried again:** a failure of the network; 429 and every status from 500 up. Not tried again: any other 4xx, a malformed response, a bug, and a reply the user stopped. _Since 2026-11-24 ([ADR-0056](0056-the-usage-panel-shows-money-each-agents-cost-and-the-accounts-month.md)), not a 429 that Anthropic marks as the monthly spend cap (`error_code` `enforced_spend_limit_reached`): it fails until the month turns, so trying it again only delays the failure._
8. **A request to stop ends a wait at once,** and the reply ends as cancelled.
9. **The same request is sent again:** the context is chosen once per call, so `context_selected` is recorded once however many attempts follow.

How it was carried out, reported after the code and not discussed before it:

10. **Without a way to wait, nothing is tried again.** The turn's `retry` option is optional, like its observer.
11. **The turn learns which request failed by listening to the log** for the `wire_request_sent` events of its call. When no traffic is recorded, `after` is left out.
12. **An error reported inside a stream is marked by its type** (`overloaded_error`, `api_error`, `rate_limit_error`), since it has no status. It is tried again only if it arrives before any event of the reply, which is rule 1.
13. **`retry-after` is read as seconds.** Its other form, a date, is not read: it would need the clock, and the provider does not send it.
14. **The wait the provider asked for is part of an error's description** (`retryAfterMs`), so a failure can say it.
15. **Chance only shortens a wait.** With several calls open, the bar says Retrying only when every one of them is waiting.

## Options considered

A failure after the reply has started:

| Option                        | For                                                          | Against                                                                                  |
| ----------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| **Final**                     | One reply per call; the history and the panels are untouched | A reply cut off halfway is not recovered                                                 |
| Set the part aside, try again | Recovers from a break in the middle                          | Two replies under one call: a level for an attempt, and every reader learns which counts |

The policy:

| Option                    | For                                                 | Against                                                    |
| ------------------------- | --------------------------------------------------- | ---------------------------------------------------------- |
| **Three attempts, fixed** | What the provider's SDKs do; three seconds at worst | An overload that lasts longer still fails                  |
| The same, with a setting  | Can be turned off or made patient                   | One more thing to configure and test                       |
| Six attempts, fixed       | Gets through longer overloads                       | A prompt that cannot succeed takes half a minute to say so |

Who decides what is worth another try:

| Option                     | For                                               | Against                                                       |
| -------------------------- | ------------------------------------------------- | ------------------------------------------------------------- |
| **The adapter marks it**   | Only the adapter knows its provider's error types | Each adapter must remember to mark its errors                 |
| Core reads the HTTP status | Nothing for an adapter to do                      | An error inside a stream has no status; 529 is one provider's |

## Trade-off analysis

The owner chose the recommended option each time. Rule 1 is what keeps this increment small: with it, an attempt that is tried again has left nothing in the history, so no reader of replies changes. It also makes "the newest request of a call" the one that was answered, always, which ADR-0014 relied on.

Fixing the policy in code means a test or a demonstration cannot turn retrying off from outside. The offline proof did not need to: the waits are short.

Reading which request failed from the log keeps the wire observer as it is, at the cost of the turn listening for one more kind of event.

## Consequences

- A turn that fails for a passing reason takes up to about three seconds longer to say so, or as long as the provider asked, up to a minute per wait.
- The program's output changes for one situation that already existed: a connection that is refused now shows two retry lines and three requests before the failure.
- `ApiError` has two more fields, and an adapter that does not set them is never retried.
- The bar has a fourth word.
- While a call waits, the Conversation panel still shows "Arriving…" under the retry line.
- **Not tried:** a real 429 or 529. Whether the provider bills anything for a request it answers with an error is not known.
- **Not read:** the `x-ratelimit-*` headers, and statuses 408 and 409, which the reference does not name.

## Revisit when

- Increment 6b is built: a silence is one more failure, and whether it is tried again after a reply has started is rule 1's question again. _Built, [ADR-0017](0017-a-call-that-goes-silent-is-ended-as-a-failure.md): rule 1 holds for a silence too._
- The second provider arrives (Milestone 4): its adapter marks its own errors, and the contract suite checks that it does.
- Tools arrive (Milestone 5): a call in the middle of a tool loop that fails for a passing reason should not lose the loop.
- The policy needs to differ by situation: make it a setting then.
