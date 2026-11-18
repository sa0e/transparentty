# ADR-0029: A conversation's model is chosen from its provider's own list

**Status:** Accepted
**Date:** 2026-11-15
**Deciders:** Project owner
**Amends:** [ADR-0028](0028-sessions-are-opened-from-the-page-and-the-app-opens-with-none.md), decision 6; the one model per provider of [ADR-0022](0022-a-second-provider-chosen-per-conversation.md)

## Context

The problem the owner reported when sessions were redesigned was choosing the model: "if I want to pick a different model, I have to already start a new conversation" (ADR-0028). Milestone 8 increment 2b put "Answered by" above the prompt box, but it offered each provider set up with the one model `.env` names for it. In 2b's brief the owner chose "any model of a provider" over that, as an increment of its own (2d). Asked next whether a query lists each provider's models, they gave its design: "on session start or with a manual refresh button or something, we can retrieve that list and present it to the user to select their model".

Both providers have such a list, and neither bills for it. The owner approved asking both once, live, on 2026-11-15, before the parsers were written:

- **Anthropic, `GET /v1/models`:** 14 models on one page (`has_more` false), newest first. Each has `id`, `display_name`, `created_at`, `line`, `max_input_tokens`, `max_tokens`, `lifecycle`, `deprecated_at`, `retires_at` and a `capabilities` tree. Under `capabilities.thinking.types`, twelve take `adaptive`; Claude Opus 4.5 and Claude Haiku 4.5 do not, and take `enabled` (a budget) or `disabled`. Every request the program sends asks for adaptive thinking.
- **The owner's local server, `GET <base>/models`:** OpenAI's shape, `{"object":"list","data":[…]}`, with five models, and four fields of its own on each: `loaded`, `quant`, `display_name` and `status`. One of the five is an image model, which the list does not mark.

What the code held: a provider was set up with one model (`ProviderChoice`), and the turns looked a conversation's answerer up by provider and model together, falling back to the first provider when the pair was not set up. The page's desk did the same. A conversation started with any other model would have been answered by the first provider's model, silently.

## Decision

Decided by the owner, in 2d's brief:

1. **Any model a provider lists can answer a conversation,** chosen in the page wherever a provider is chosen: before a session's first prompt, for a new conversation, and for a split.
2. **The lists are asked for when a session starts, and again by a Refresh button beside the picker.** A session starts when the app starts with a page to serve, from New session, and when a saved session is opened.
3. **A model whose list says it does not take adaptive thinking is asked for no reasoning.** The picker says so beside it ("no reasoning asked for"), and the request shows it: it has no `thinking` field. _Tried live on 2026-11-15 (Milestone 8 increment 3): Claude Haiku 4.5, sent no `thinking` field, answered; and the program's own asking for both lists worked at every start._
4. **The model set in `.env` is chosen first,** and is always offered, listed or not.
5. **One increment,** not 2d1 (the agent) and 2d2 (the page).
6. **Both lists were asked for live before the parsers were written.** Anthropic's answer is a fixture as it came (`test/fixtures/anthropic/models.json`); the local server's is not committed, and its fixture is written by hand in its shape with made-up names.

Mine, shown in the brief and not objected to:

7. **The agent asks, not the page,** so the keys stay in the agent, and each asking is on the record: `models_asked {provider, why}` (`start` or `refresh`), the exchange under it as `wire_request_sent` and the rest, key redacted, then `models_listed {provider, models}` or `models_unlisted {provider, error}`. A listed model is `{id, name?, reasons?}`: `name` when the list gives one other than the id, `reasons` when the list says whether the model takes the adapter's reasoning setting. Anthropic's adapter reads it from `capabilities.thinking.types.adaptive.supported`; the OpenAI-compatible list says nothing of it. _Since 2026-11-17 a listed model also has `inputLimit?`, Anthropic's `max_input_tokens`, for the Usage panel ([ADR-0036](0036-the-usage-panel-sums-the-log-per-agent-against-the-models-listed-limit.md))._ _Since 2026-11-18 it also has `efforts?`, the levels `capabilities.effort` gives ([ADR-0037](0037-each-agent-works-at-an-effort-level-its-models-list-gives.md))._
8. **Each session asks for itself,** so its log holds the list it was offered, with the request that fetched it. Asking once per run and copying the list into each session would save one free request per provider per switch, and leave a log holding a list it did not ask for.
9. **Only a run that serves the page asks.** The terminal's one-shot run has no picker and keeps the model set in `.env`.
10. **A model named by `start` or `fork` must be the one set up for its provider, or one the provider's newest list in this session's log holds;** anything else is refused as `unknown_model`. A provider that gave no list offers its model set up, and the page says why.
11. **A conversation is answered by its own model,** with the provider it names (`choiceFor` in the turns, `answererOf` in the desk). Which provider is not set up is still answered by the first: that is increment 2c's to refuse. _Refused since 2c as `provider_not_set_up` (ADR-0027, decision 17)._
12. **The picker groups the models by provider,** the model set up first, then the list's own order, each with its name and id, and a line of what each list holds (`anthropic 14 models · openai-compatible asking…`). It is one component used in the three places.
13. **A provider has 15 seconds to answer** (`LIST_SECONDS`); after that its asking ends as `models_unlisted`.
14. **The offline stand-in answers `GET …/v1/models`** with the recorded list, so the page can be tried for free; any other path gives 404, as a server without a list does.

## Options considered

When the lists are asked for:

| Option                                   | For                                                    | Against                                                  |
| ---------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------- |
| **At each session's start, and Refresh** | The owner's design; each log holds what it was offered | One request per provider at each switch, free            |
| Once per run, copied into each session   | One request per provider per run                       | A log holds a list it did not ask for                    |
| Only on Refresh                          | No request unless wanted                               | The picker starts with one model per provider every time |

A model that does not take adaptive thinking:

| Option                      | For                                         | Against                                                 |
| --------------------------- | ------------------------------------------- | ------------------------------------------------------- |
| **Ask it for no reasoning** | It can be used; the request says what it is | It answers without reasoning                            |
| Leave it out of the list    | No model behaves differently                | A model the account may use cannot be chosen            |
| Give it a thinking budget   | It reasons                                  | A new setting, and a second request shape to keep alike |

## Consequences

- A conversation records the model it was started with (`conversation_started`), and every call it makes asks for that model.
- Each session's log holds one asking per provider per start, and one per Refresh.
- The page offers models as the provider lists them, including ones that cannot chat, such as the local server's image model; choosing one fails at its first request, with the provider's error.
- **Not covered:** settings of a model's own (effort, its own most tokens: the program's 16,000 fit every model listed); a list that arrives after its session was left, which is recorded in that log in memory only; a page counterpart for the model set in `.env` (ADR-0028, decision 8).

## Revisit when

- A model needs settings of its own, such as effort or a smaller limit on tokens.
- A provider's list grows long enough that a select is hard to use.
- A provider's list is slow enough that a session's start feels it.
