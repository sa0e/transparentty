# ADR-0037: Each agent works at an effort level its model's list gives

**Status:** Accepted
**Date:** 2026-11-18
**Deciders:** Project owner

## Context

On 2026-11-18 the owner wrote: "We don't have anywhere to set model options. Like in this app I can set effort and this 'ultracode' setting. Who gives us that list? The anthropic endpoint tells us?"

What was found:

- **Effort is a field of the request,** `output_config: {effort: "low" | "medium" | "high" | "xhigh" | "max"}`, generally available, with no beta header. It sets how much the model thinks and how many tool calls it makes before it answers. A request without it runs at the model's own default: `medium` on Claude Opus 5.5 and Claude Haiku 5.5, `high` on the other current models (the API's documentation, through the claude-api reference).
- **The program sent none,** so every Claude Opus 5.5 agent ran at `medium`.
- **Anthropic's `GET /v1/models` says which levels a model takes,** under `capabilities.effort`, a `supported` flag per level: all five for `claude-opus-5-5` and `claude-fable-5-2`, none for `claude-haiku-4-5-20251001` (the recorded list, `test/fixtures/anthropic/models.json`). It does not say which level is a model's default.
- **The owner's local server lists no capabilities.** OpenAI-style servers often take a `reasoning_effort` field; whether this one honours it was not tried.
- **Changing the effort of a running conversation** invalidates the cached messages, so the next request writes the conversation to the cache again (the API's documentation). A beta sends the change as a message in the conversation instead, and keeps the cache.
- **"Ultracode" is not a model option:** it is Claude Code's own setting for running work as several agents. Nothing of it belongs here; the nearest is O1, subagents.

The brief showed the setting in New agent, on the desk of a running agent with the cost of a change, and for a model that takes none.

## Decision

The owner's, from the brief:

1. **An agent always has an effort level when its model's list gives levels,** and every request names it: the owner's words, "we must always have an effort selection".
2. **The level starts at `high` for every model** (the owner's choice, against my recommendation of a table of each model's documented default; the list gives none). Claude Opus 5.5 agents therefore move from an implicit `medium` to `high`.
3. **The level can be changed between turns,** on the desk, beside the cache's lifetime; the desk says first that the next request writes the conversation to the cache again (the recommended option). The beta that keeps the cache is not used.
4. **The local server's agents are offered nothing,** and nothing is sent, as before (the recommended option).
5. **A profile's preferred effort comes later** (the recommended option).

Mine, shown in the brief or since:

6. **The levels are the Messages API's five, in core** (`src/core/effort.ts`, `EFFORTS`, `Effort`), lowest first. A model's levels are kept from its list as `ListedModel.efforts`; a model whose list gives none has the field absent.
7. **The level a request names** is `effortFor(chosen, levels)`: the one chosen, when the model takes it; else `high`; else the highest level the model takes below `high`, or its lowest when it takes none below; none when the list gives no levels or no list has arrived.
8. **A choice is an event,** `effort_set {effort}` under its conversation, as the cache's lifetime is. `start` and `fork` take an `effort`, checked against the model's newest list before anything is recorded (`unknown_effort`), and recorded right after `conversation_started`. `set_effort {effort, conversation?}` changes it, refused as `unknown_effort` for a level the list does not give and as `no_change` for the level already in force. A split with none takes its origin's, as far as its own model takes it (`effortOf`).
9. **Each call records the level it asked for** in `model_call_started.effort`, and the request's outline shows `output_config` among its settings, so the Context panel and the Inspector show it.
10. **Only the conversation's own turns name a level.** A rationing or summarizing call sends none, and runs at its model's default.
11. **The terminal prints a line when a level is chosen:** `[conversation 13: the model is asked to work at low effort, from its next request]`.

The increments:

1. **The harness:** the levels from the list, the commands and the event, the level on every request. Tested; tried against the stand-in.
2. **The page:** the picker in New agent, in a split's choices and on the desk, with the cost of a change.
3. **A live check,** about three requests, approved before it runs: that the API takes the field beside the program's cache markers, and what a change costs in cache writes.

_Increment 2, 2026-11-18, built as briefed. Mine: the picker always shows the level in force, worked out with `effortFor`; a split sends a level only when one was picked, so it otherwise keeps its origin's; the desk's note gives as the cost of a change what the next request would have read from the cache, an upper bound, since the cached start (tools and system prompt) is kept, and shows it only while something is read._

_Increment 3, 2026-11-18, the live check ([2026-11-18-effort-probe.md](../research/2026-11-18-effort-probe.md)), four requests, about 1.6 cents: the API took the level beside the program's markers and thinking; and a change from `high` to `low` lost nothing from the cache: the next request read all 2,373 tokens cached before it and wrote only its new turn. The documentation's warning, which decision 3 and the desk's note rest on, did not hold on that run, whose replies most likely held little reasoning. The desk's note overstated the cost of a change, and the owner chose to remove it ("Remove the note", against checking first with replies that carry reasoning): a change of effort on the desk now says nothing of the cache._

## Options considered

### Option A: a level per agent, offered from its model's list (chosen)

| Dimension    | Assessment                                                                     |
| ------------ | ------------------------------------------------------------------------------ |
| Fit          | A reviewer and a quick helper in one session can work at different levels      |
| Correctness  | A level the model does not take is never sent, so no request is refused for it |
| Transparency | Every request names its level; the log says who chose it and when              |

### Option B: one level for the whole session

| Dimension | Assessment                                        |
| --------- | ------------------------------------------------- |
| Fit       | Agents with different jobs share one level        |
| Cost      | One change rewrites every agent's cached messages |

### Option C: the same five levels for every model

| Dimension   | Assessment                                                 |
| ----------- | ---------------------------------------------------------- |
| Correctness | Claude Haiku 4.5 refuses the field; the request would fail |

### Option D: send nothing until a level is chosen

| Dimension    | Assessment                                                                  |
| ------------ | --------------------------------------------------------------------------- |
| Transparency | The level in force would be the provider's, unseen; the owner declined this |

## Trade-off analysis

Starting every model at `high` is simpler than a table of each model's documented default, and puts every agent at one level the owner can see, at the price of more thinking, and tokens, on the two models whose own default is `medium`. Changing the level between turns costs a cache write the beta would avoid; the desk shows that cost first, and the beta can come later if the cost matters.

## Consequences

- **Easier:** asking an agent to think harder, or less, and seeing which level each request carried.
- **Harder:** a model whose default the owner wants must be chosen by hand.
- **Not done:** a level for the local server; a profile's preferred level; the beta that keeps the cache when the level changes; a level for rationing and summary calls.

## Revisit when

- A change of effort is seen to cost a cache rewrite after all, for instance with replies that carry reasoning: then the desk's note, or the beta that sends the change as a message.

- The owner's server is found to honour `reasoning_effort`, or its list starts to give levels.
- The cache writes after a change prove costly: then the beta's message in the conversation.
- A model's list gives levels under other names.
