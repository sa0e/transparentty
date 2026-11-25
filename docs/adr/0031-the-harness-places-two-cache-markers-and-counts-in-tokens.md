# ADR-0031: The harness places two cache markers, the lifetime is the user's choice, and cost is counted in tokens

**Status:** Accepted; decision 3 superseded by [ADR-0056](0056-the-usage-panel-shows-money-each-agents-cost-and-the-accounts-month.md) (the Usage panel shows money)
**Date:** 2026-11-16
**Deciders:** Project owner

## Context

Milestone 10, caching and cost, follows Milestone 9. Its design discussion was held on 2026-11-16, within the owner's run to Milestone 11 ("Let's try to complete everything up until milestone 11 and then we need to re-examine where we're at"), which stops for each milestone's design discussion.

What the code and the documents held when the discussion began:

- **No request asks for caching.** Neither adapter sets a cache marker, so every Anthropic request pays the full input price for everything it sends. The Anthropic adapter already reads `cache_read_input_tokens` and `cache_creation_input_tokens` into `Usage.cacheReadTokens` and `cacheWriteTokens`, which the terminal and the page show; they have always been zero.
- **The prefix is already stable where caching needs it.** The tools are the same list in the same order on every request, and since Milestone 9 the system prompt is fixed when a conversation starts (ADR-0030, decision 9). What changes a prefix is what the user does: a removal (ADR-0018), an edit (ADR-0024), a split, another model, and an agent's memory tool, which an agent's conversation is offered and others are not (ADR-0030, increment 4).
- **The roadmap's "Preview" layer** ("Direction after the landscape check" in `architecture.md`): see the next request and the estimated cache cost of pending changes before they apply. The desk's warning before a removal (ADR-0018) counts the reasoning a change loses, not tokens.
- **The provider's rules,** read on 2026-11-16 from the prompt caching, pricing, streaming, thinking and token counting pages of the platform documentation:
  - A marker is `cache_control: {"type": "ephemeral"}` on a block: a tool, a system block, or a message's text, tool call or tool result; not a thinking block. Up to 4 markers; markers themselves cost nothing. A request may instead carry one top-level `cache_control`, which the provider places on the last block and moves forward.
  - The prefix is tools, then system, then messages, and must be identical byte for byte. The provider writes entries only at markers, and looks back at most 20 blocks from each marker for an entry an earlier request wrote.
  - The least that is cached is 512 tokens on Opus 5.5, Sonnet 5.5 and Haiku 5.5 (more on older models); below it nothing is cached and no error is given.
  - A 5-minute entry costs 1.25 times the input price to write and is refreshed free each time it is read; a 1-hour entry (`"ttl": "1h"`) costs 2 times; a read costs 0.05 times on Opus 5.5 and Sonnet 5.5, 0.1 times on others. In one request, 1-hour entries must come before 5-minute ones.
  - `input_tokens` counts only what was neither read nor written; `cache_creation` splits the writes by lifetime.
  - Changing the thinking settings or dropping a thinking block invalidates the cache from that point; the token counting endpoint is free and knows nothing of the cache.
- **The owner's endpoint** caches by itself on its server, and its counts are not comparable with Anthropic's (Milestone 6's live run).

The brief proposed two markers placed by the harness, 1 hour for the shared start and 5 minutes for the rest, a dated price table shown as estimates, and a preview estimated from the last request, with a drawing of three requests: one that writes everything, one that reads up to the old marker, and one after an edit, which reads only the tools and the system prompt. The owner chose two of the recommended answers and two of their own.

## Decision

Decided by the owner:

1. **The harness places two markers on every Anthropic request, and records where.** One after the system prompt, so every conversation and split with the same tools and prompt shares that start; one on the last block of the request, so the next request reads what this one wrote. Each request's record says which item each marker followed and its lifetime, and the desk shows them.
2. **How long the cache keeps an entry is the user's choice, per conversation, on the page:** 5 minutes until the user changes it, or 1 hour. It is chosen beside the model where a conversation starts or is split, and can be changed for a conversation that is going; a change is an event and holds from the next request. _Built on the page in increment 5 (2026-11-16): `LifetimePicker` ("kept in the cache") in the prompt box before the first prompt, in New conversation, and beside Split after this, whose first choice is the conversation's own; and on the desk for the conversation shown, which sends `set_cache`. The desk also says where the last request's markers stood, and the Conversations panel each conversation's totals and the session's._
3. **Cost is counted in tokens only.** No prices and no money anywhere: tokens sent at the full price, read from the cache, written to it (by lifetime), and generated, per request, per conversation and per session. _Built in increment 3 (2026-11-16): `src/core/totals.ts`, a fold of each call's counts as they arrived, a completed reply's own counts its last word, so a reply stopped after its first count is counted; a conversation's totals are its own calls'. The terminal says them after a conversation's second request and each one after._ _Superseded on 2026-11-24 by [ADR-0056](0056-the-usage-panel-shows-money-each-agents-cost-and-the-accounts-month.md): the tokens are still counted, and the Usage panel adds each agent's cost at a dated price table, and the account's month from Anthropic._
4. **Before a change, the desk estimates what the next request will read from the cache and write to it, in tokens, with nothing sent.** The estimate comes from the last answered request's counts and each item's size in characters, and says that it is an estimate. _Built in increment 4 (2026-11-16): `previewCache` in `src/core/cache.ts`. An answered request whose items begin the next request's, same model and start, still kept, gives the read exactly (its counted input less what followed its last marker); without one, the start alone at the ratio of tokens to characters of the last request; the rest is written. An entry is kept while its lifetime has not run out since a request last used it, so a long pause shows as gone. The desk shows it under its summary at all times, so a change's cost is seen before the next request; the bar that asks before a change that loses reasoning adds how it moves the writes. The bar does not ask for a change that costs cache alone, my choice: a change costs nothing until the next request._

Mine, shown in the brief or following from the owner's answers:

5. **The markers are placed by a pure function in core from the request the selection built,** so the turn, the desk's preview and the tests share one rule; the Anthropic adapter writes them as `cache_control`, and the OpenAI-compatible adapter ignores them. Both markers take the conversation's lifetime, so the rule that 1-hour entries come first always holds. _Built in increment 2 (2026-11-16): `cacheMarkersOf` in `src/core/cache.ts` gives `["system", <last item sent>]`; `context_selected` records them with the lifetime as `cache`, for a provider whose port says `cacheMarkers`, Anthropic's alone; `ModelRequest.cache` carries the lifetime, and the adapter marks the system prompt's last block and the last message's last block, a message of plain text becoming one block. A lifetime is `cache_lifetime_set` under its conversation, from `start` or `fork` with `cache`, or the command `set_cache`; `lifetimeOf` walks to the origin, else 5 minutes._
6. **A conversation started from nothing, or a split that names no lifetime, takes 5 minutes; a split that names none keeps its origin's.**
7. **A request too short to be cached still carries its markers.** The provider caches nothing below its minimum and says so in its counts; the record and the counts show it.
8. **The adapter reads the writes by lifetime** (`cache_creation.ephemeral_5m_input_tokens` and `ephemeral_1h_input_tokens`) where the provider sends them. _The probe found them in `message_start` only._
9. **The milestone starts with a live probe on Anthropic,** within the run's pre-approved budget, as C1 and C3 did: the markers as placed, both lifetimes, the counts in `message_start` and `message_delta`, a split reading the shared start, and an edit's cost against the preview's estimate. _Run on 2026-11-16 ([the note](../research/2026-11-16-cache-probe.md)), seven requests, about 3.7 cents: every expectation held; the shared start was 2,269 of about 2,350 tokens; an edit read only that start; the writes by lifetime come only in `message_start`, which decision 8 must read; nothing in the design changes._

## Options considered

Where the markers go:

| Option                           | For                                                                        | Against                                                    |
| -------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------- |
| **Two, placed and recorded**     | The shared start kept apart; the harness can say exactly what it asked for | A rule of the harness's own to keep right                  |
| The provider's automatic one     | One field; nothing to place                                                | The shared start is not kept apart; placed by the provider |
| The user places them on the desk | Nothing the user did not ask for                                           | No caching until the user acts                             |

How long an entry lasts:

| Option                           | For                                          | Against                                     |
| -------------------------------- | -------------------------------------------- | ------------------------------------------- |
| 1 hour for the start, 5 for rest | A pause keeps the shared start               | A rule the user did not choose              |
| 5 minutes for all                | The cheapest writes                          | A pause of over 5 minutes writes it again   |
| **A choice on the page**         | The user decides what their pauses are worth | One more choice where a conversation starts |

Cost:

| Option                 | For                                                          | Against                             |
| ---------------------- | ------------------------------------------------------------ | ----------------------------------- |
| A dated price table    | Money is what a user weighs                                  | Prices go stale; a table to keep    |
| **Tokens only**        | Nothing to go stale; the counts are the provider's own words | The user works out money themselves |
| Prices the user enters | No table to keep                                             | No money until entered              |

The preview:

| Option                        | For                    | Against                                   |
| ----------------------------- | ---------------------- | ----------------------------------------- |
| **An estimate, nothing sent** | Instant, offline, free | An estimate, from characters              |
| Counted by the provider       | Exact counts           | A request at every change; no cache in it |
| After the fact only           | Only real numbers      | No warning before a change                |

## Trade-off analysis

Placing the markers in the harness keeps the transparency principle: the user can see, on each request, exactly what was asked to be cached and for how long, and the shared start is worth keeping apart because splits and new conversations reuse it. Leaving the lifetime to the user puts the trade of a 2x write against a lost pause where the owner wants it; the price is a picker beside the model. Counting tokens only keeps the program free of prices that go stale, at the cost of the user doing the arithmetic. Estimating the preview offline keeps a change free until it is made, as ADR-0018 asks, at the cost of an estimate the live probe will check.

## Consequences

- Every Anthropic request carries two markers; reads from the cache should become the larger part of a long conversation's input. _Seen live on 2026-11-16 (increment 6, [the note](../research/2026-11-16-cache-live-check.md)): from the second turn on, each turn read all the turn before wrote and wrote about 23 tokens; the preview's read was exact where an entry matched and about 3% high where only the start did; its writes leave out the prompt still to be typed._
- A conversation records its lifetime, and each request what it asked to be cached.
- The page shows tokens read, written and sent at the full price, and before a change, what the next request will read and write.
- **Not covered:** money; caching on the OpenAI-compatible endpoint, which caches by itself; a marker the user pins; pre-warming a cache with an empty request; mid-conversation system messages and inline tools, which keep a prefix when the system prompt or tools change.

## Revisit when

- The live probe disagrees with the provider's documentation.
- A user wants money, or the provider's counts stop being enough to work it out.
- The tools or the system prompt change within a conversation, as "use the new text" (ADR-0030, decision 9) would: the provider's mid-conversation system messages keep the prefix.
- Compaction (Milestone 11) rewrites the start of a conversation, which writes the cache again.
