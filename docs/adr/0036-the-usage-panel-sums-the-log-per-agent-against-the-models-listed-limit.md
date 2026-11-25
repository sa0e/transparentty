# ADR-0036: The Usage panel sums the log per agent, and measures the context against the model's listed limit

**Status:** Accepted; the panel, and decisions 3 and 9, replaced by [ADR-0056](0056-the-usage-panel-shows-money-each-agents-cost-and-the-accounts-month.md) (the panel shows money); its limit in core stays
**Date:** 2026-11-17
**Deciders:** Project owner

## Context

On 2026-11-17 the owner tidied the Session panel and removed its line of the session's totals ("This session: 3 requests · 9,213 in · 1,615 out"), with "We need another location somewhere that shows these stats as well as context window usage and other agent stats". They then asked to design that place.

What the program held:

- **Every count but one is in the log already.** Each reply reports its tokens, and `src/core/totals.ts` sums them per conversation and for the session: requests, input sent at the full price, read from the cache and written to it, and output ([ADR-0031](0031-the-harness-places-two-cache-markers-and-counts-in-tokens.md)). A rationing or summary call counts with its conversation ([ADR-0032](0032-tool-results-are-rationed-as-edits-and-old-turns-summarized.md)), and its own events say what it rationed or proposed.
- **The context window's size is not kept.** Anthropic's `GET /v1/models` gives each model's `max_input_tokens`: 1,000,000 for `claude-opus-5-5` and the other current models, 200,000 for Claude Opus 4.5 and Claude Haiku 4.5 (the recorded answer, `test/fixtures/anthropic/models.json`). `readModelsPage` kept only the id, the name and whether the model reasons ([ADR-0029](0029-a-conversations-model-is-chosen-from-its-providers-own-list.md)).
- **The owner's local server lists no limit,** and its input counts after a conversation's first request seem to leave out what the server holds in its own cache (Milestone 4's measurements, in the hand-off notes). So a count from it is not the size of what it was given.
- **The page shows one request's count already:** the Context panel says what the provider counted for the last request it answered, beside the desk's estimate of the next one, in characters. Neither is set against a limit.

The brief showed three places with a mockup: a Usage panel at the session level, a block on top of the Context panel, and a pill in the bar that opens a popover.

## Decision

The owner's, from the brief:

1. **A Usage panel at the session level,** beside Calls and Events: a row per agent, and the session's sum in a last row, "This session". A click on an agent's row chooses that agent, as a click on a Calls row does (the recommended option).
2. **An agent's context is its newest request's input as the provider counted it,** sent at the full price, read from the cache and written to it together, set against the limit the model's list gives (the recommended option). It is exact, and one reply behind; the desk's estimate stays in the Context panel.
3. **Its columns,** beside the agent, its context, its requests and its tokens in and out: what the cache read and wrote, and what was rationed and summarized, with what those calls cost. Not tool calls, which Calls lists, and not retries and failures. _Replaced on 2026-11-24 by [ADR-0056](0056-the-usage-panel-shows-money-each-agents-cost-and-the-accounts-month.md): the Monitor and the Context panel show these counts, and the panel shows money._
4. **A gauge for the chosen agent beside the prompt box, later,** once the panel is built (the recommended option).

Mine, shown in the brief or since:

5. **The limit is kept from the list as `ListedModel.inputLimit`,** from Anthropic's `max_input_tokens`. A value that is not a whole number above nought is left out, and the model kept, so that an odd value costs the limit and not the list. The output limit, `max_tokens`, is not kept, since nothing uses it. _Since A1, increment 3 (2026-11-19), it is kept as `ListedModel.outputLimit`, and a request asks for it ([ADR-0043](0043-the-agent-works-until-the-task-is-done-and-added-text-is-a-prompt-file.md), decision 6)._ The OpenAI-compatible parser keeps none, since the owner's server lists none. _Since [ADR-0044](0044-when-the-context-nears-the-window-the-harness-summarizes-the-turn-so-far.md), increment 2 (2026-11-19), it keeps a loaded model's `context_length`, which the owner's server now lists, and reads the list again before each request._
6. **Nothing new is sent or recorded as its own event.** The limit travels in `models_listed`, which the log already holds; the panel is a fold of the log, like Calls. A session file written before keeps no limit, and its agents read as having none until the lists are asked for again.
7. **An agent's limit is its model's in its provider's newest list** (`listedModel`). When the model is not listed, or the list gives no limit, the panel shows the count with no gauge, and says why; for the local server it also says that its counts leave out what its cache holds.
8. **Only the agent's own turns count for its context:** a rationing or summary call holds a result or old turns, not the conversation, so its input is not the agent's context. Its tokens do count in the agent's totals, as they did.
9. **No money:** the panel counts in tokens, as ADR-0031 decided. _Superseded on 2026-11-24 by [ADR-0056](0056-the-usage-panel-shows-money-each-agents-cost-and-the-accounts-month.md)._

The increments:

1. **The limit in core:** `ListedModel.inputLimit` and the parser, tested on the recorded list.
2. **The panel:** its fold, the table, the session's row, the click; in the Panels menu and the default arrangement. If it runs past about 150 lines, the rationing and summaries columns are a step of their own.
3. **Later:** the chosen agent's gauge beside the prompt box.

_Increment 2, 2026-11-18. The owner's answers in its brief: the context cell is a bar and a whole percent, the counts on hover ("Bar and percent", against my recommendation of a bar and the count); a click on a row chooses the agent and brings no panel forward (recommended); every column in one step (against my recommendation of two). Mine: the note on a model with no listed limit is the same for every provider, "no limit listed", with the caution about a provider that keeps its own cache on hover, rather than the page naming the local server; the bar is drawn in the waiting colour past 80%; core's totals record each call's kind (`CallKind`) for `contextOf` and the rationing and summaries columns._

## Options considered

### Option A: a Usage panel at the session level (chosen)

| Dimension | Assessment                                                                                                                                             |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Levels    | Fits the session's level ([ADR-0035](0035-the-page-is-read-in-levels-and-shared-panels-sit-on-a-rail-outside-the-session.md)), beside Calls and Events |
| Room      | Every agent and the session's sum at once; one more panel in the Panels menu                                                                           |
| Cost      | A fold and a table, as Calls is                                                                                                                        |

### Option B: a block on top of the Context panel

| Dimension | Assessment                                                   |
| --------- | ------------------------------------------------------------ |
| Levels    | The chosen agent only: the session's sum has no place        |
| Room      | Pushes the desk down in the panel that most needs its height |

### Option C: a pill in the bar that opens a popover

| Dimension | Assessment                                                               |
| --------- | ------------------------------------------------------------------------ |
| Sight     | The session's tokens always in view                                      |
| Room      | A popover is small, and closes when the reader clicks into another panel |

## Trade-off analysis

A panel costs a place in the arrangement and is not always in sight, where a pill would be; in exchange it holds every agent and the session's sum side by side, and follows the levels the page is read in. Counting the newest request rather than estimating the next one gives a number the provider stands behind, one reply late; the estimate is in the Context panel for whoever needs the next request's size.

## Consequences

- **Easier:** seeing which agent is near its window's end, and what a session cost in tokens, without adding up rows.
- **Harder:** nothing in the harness; the page has one more fold over the log.
- **Not done:** a limit from the local server, which lists none (_since [ADR-0044](0044-when-the-context-nears-the-window-the-harness-summarizes-the-turn-so-far.md), decision 3, set on the page instead_); the desk's estimate against the limit; money.

## Revisit when

- A provider's list gives a limit under another name, or the owner's server starts to list one.
- A request is refused for its length below the listed limit: the account's real limit would then differ from the list's.
- The owner wants the next request's estimate beside the newest count.
