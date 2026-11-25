# ADR-0041: Anthropic is reached through the official SDK alone

**Status:** Accepted; decision 5 done by [ADR-0042](0042-the-harness-sets-every-request-header-so-the-log-shows-them-all.md) (the harness sets every request header, so the log shows them all); the SDK may be imported by any file under `src/providers/anthropic/`, by [ADR-0056](0056-the-usage-panel-shows-money-each-agents-cost-and-the-accounts-month.md), decision 14
**Date:** 2026-11-19
**Deciders:** Project owner

## Context

[ADR-0003](0003-raw-http-before-sdk.md) chose hand-written HTTP and server-sent events first and the official SDK later, to learn the protocol and then test whether the `Provider` port survives a different implementation. [ADR-0040](0040-a-second-anthropic-adapter-on-the-official-sdk-behind-the-same-port.md) planned that test as Milestone 12: a second Anthropic adapter on `@anthropic-ai/sdk`, the provider `anthropic-sdk`, switched on by a setting, with the hand-written client the default "and what becomes of the two decided after the review" (its decision 3). Its fourth increment is that review. What the first three found:

- **The port expressed everything.** The SDK adapter implements `stream`, `listModels`, an observer per call and a stop signal as the port has them; nothing in `src/core/` changed. Two contract checks were stricter than their purpose and were made to say what they mean for every adapter; two small helpers became shared.
- **The visibility ADR-0003 asked for holds.** The SDK sends through the harness's observing `fetch` (`observedFetch`), so the log shows each request as sent and each reply as it arrived.
- **What it does by itself was switched off or refused:** two retries, a 10-minute timeout, tracing, logging, the key and base URL from the environment, the webhook key (`webhookKey: null`), and `ANTHROPIC_CUSTOM_HEADERS`, which it adds to every request whatever it is given and which the harness refuses.
- **Live, the two agreed** ([the note](../research/2026-11-19-sdk-comparison.md)): the same request bytes, the same events from either parser on either's bytes, the same error, the same model list. Only the request headers differ: the SDK sends the key as a bearer token, `accept`, its own `user-agent` and eight `x-stainless-*` headers naming the operating system, processor, runtime and versions.
- **The SDK replaces little of ours.** As the default it would retire only the hand-written HTTP client, about 85 lines: the request builder (`wire.ts`), the event mapping (`stream.ts`) and the Context panel's reader (`outline.ts`) serve the SDK adapter too, and the SSE reader (`sse-stream.ts`, `core/sse.ts`) serves the OpenAI-compatible endpoint.
- **Provider names live on in the owner's data:** sessions record who answered each agent, profiles may name a provider, and an agent can only go on with a provider the run sets up.

The review's brief recommended keeping both, the hand-written client the default and the SDK an opt-in cross-check; the owner chose otherwise.

## Decision

The owner's, from the review's brief:

1. **The SDK is the default, and the hand-written HTTP client is removed** (against the recommendation to keep both with ours the default, and against the SDK first with ours second). This supersedes ADR-0040's decisions 2 and 3.
2. **The one Anthropic provider keeps the name `anthropic`** (recommended): sessions and profiles that name it go on working, now through the SDK, which sends the same bytes. `ANTHROPIC_SDK` is retired, and refused at start with a message, as earlier retired settings were.
3. **The SDK's own headers stay as it sends them, shown in the log** (recommended).
4. **The three finished probes that sent through the hand-written client move to the SDK** (recommended), so they can run again.
5. **The log's gap, the headers the runtime's `fetch` adds that no observer reports, is the next increment of its own** (recommended).

Mine:

6. **`ANTHROPIC_CUSTOM_HEADERS` is refused whenever Anthropic is set up,** not only with a switch, since every Anthropic request now goes through the SDK; without Anthropic no SDK is made, and the variable changes nothing.
7. **The contract suite keeps one Anthropic row,** the SDK fed the recorded replies, so the port is still checked against code we did not write.
8. **Two steps:** first the switch (the SDK adapter becomes the provider `anthropic`, the setting is retired, this record, the review written up); then the removal (the hand-written client, its tests and the comparison scripts, which need both adapters, deleted; the API version's constant moved to `wire.ts` for the scripts that use it; the SDK adapter folded into `src/providers/anthropic/`; `CLAUDE.md`'s rules updated).

## Options considered

| Option                                    | For                                                                                                                               | Against                                                                                                                                                                          |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep both, ours the default (recommended) | A standing cross-check: rerun the comparison when the SDK or the API changes; the project's own client stays the one that answers | A 26 MB dependency of seven packages kept for an opt-in; two clients to keep up                                                                                                  |
| Remove the SDK adapter                    | `src/` back to no run-time dependency                                                                                             | No cross-check left, which ADR-0003 counted against hand-written HTTP alone                                                                                                      |
| SDK first, ours second                    | The SDK answers by default; ours stays as a way back                                                                              | Two Anthropic groups in every picker; both clients kept up                                                                                                                       |
| **SDK only, ours removed**                | One Anthropic client, maintained by its vendor; about 85 lines and their tests gone                                               | Every request carries the SDK's headers; the cross-check is gone; the project no longer owns how it talks to Anthropic, the lesson ADR-0003 set out to learn having been learned |

## Consequences

- `@anthropic-ai/sdk`, pinned at 1.5.0, is how the harness talks to Anthropic, not a test of the port. Updating it changes what is sent: its API version is fixed in its code (`2026-10-21` in 1.5.0, the same as the request builder's), and the log is the place to see what changed.
- Every Anthropic request carries `authorization`, `accept`, `user-agent: Anthropic/JS 1.5.0` and eight `x-stainless-*` headers, each shown in the log.
- Hand-written HTTP and SSE remain for the OpenAI-compatible endpoint; the request body and the reading of Anthropic's events stay ours.
- An agent that was answered by `anthropic-sdk`, while that setting existed, can go on only by splitting it to another model.
- ADR-0003's plan, raw first and the SDK later, has run to its end; its "Revisit when" is answered here.

## Revisit when

- An SDK release does something by itself that the harness cannot switch off or show.
- The SDK cannot express something the port needs, such as a beta flow the request builder sends.
- The owner wants the cross-check back: the comparison script and the hand-written client are in the history, at `7018cd7`, the switch, the last commit that has them.
