# ADR-0052: Gemini is a third provider, reached through the Interactions API with nothing stored

**Status:** Accepted
**Date:** 2026-11-21
**Deciders:** Project owner

_Renumbered on 2026-11-22 from 0051, at the owner's word: the list panels' ADR, written the same day in another session, reached `main` with that number first. Gemini's commits, `f091b9e` to `641cd74`, still say "ADR-0051's plan"._

## Context

On 2026-11-21 the owner asked whether Google's models could be reached as well. When told that the OpenAI-compatible endpoint could likely point at Google's compatible address, they said: "I don't want to replace the openAI endpoint, I want to add a gemini specific (3rd option)."

What the code held when they asked:

- **Two providers behind the port** (`src/core/provider.ts`): Anthropic, through the official SDK ([ADR-0041](0041-anthropic-is-reached-through-the-official-sdk-alone.md)), and an OpenAI-compatible endpoint, whose HTTP and SSE parsing are hand-written on purpose. The shared SSE reader is `src/providers/sse-stream.ts`.
- **Every provider set up is offered,** and a model is chosen in the Session panel's picker from its provider's list ([ADR-0049](0049-settings-are-a-file-of-ours-set-from-the-page-with-the-environment-over-them.md), [ADR-0050](0050-a-model-is-chosen-in-the-picker-and-settings-set-up-only-the-endpoints.md)). A provider is set up in the Settings sheet; the endpoint has one slot, which the owner's local server holds.
- **The conversation is ours:** the whole of it is sent with each request, and the harness changes what it sends, trimming old results (relief) and leaving out what the user takes out.

Google offers two APIs on the same address and key. **generateContent** is the older one; Google's overview says it "remains fully supported" but calls it legacy. The **Interactions API** is the one Google recommends, and new models outside its main line launch only there. Interactions keeps every exchange on Google's side by default, 55 days on a paid key and 1 day on a free one, unless a request says `store: false`. Its docs did not say whether a tool's result can go back without that stored state. The owner leaned toward Interactions; my brief had leaned the other way on that one open question.

A probe settled it ([its answers](../research/2026-11-21-gemini-probe.md)), once, with `gemini-3.8-flash`:

- **A tool round works through Interactions with nothing stored.** The whole conversation went back as steps, with `store: false` and no earlier interaction named, and the model answered from the tool's result. With `store: false`, no interaction id comes back at all.
- **A thought's signature was still taken after an earlier message changed.** Anthropic refuses that unless told otherwise.
- **A thinking level the model does not take is refused** with a 400. Google's list of models says whether a model thinks, but not which levels it takes.
- **Interactions sends a keep-alive every 15 s while the model works;** generateContent sent nothing for 118 s.
- **No thought summaries came** from either API, for thoughts of 18 to 74 tokens.
- **Of 65 models listed, 49 can generate content,** among them speech, image, music and robotics models. The list's fields do not tell the ones that can work as an agent from the rest.

## Decision

The owner's:

1. **Gemini is a third provider, `gemini`, reached through the Interactions API** (over generateContent, which my brief recommended before the probe). The OpenAI-compatible endpoint stays as it is.

Mine, accepted by the owner on review:

2. **Every request says `store: false` and sends the whole conversation,** naming no earlier interaction. A test holds every request to it, and the log's outline of each request shows it. Nothing of the conversation is kept on Google's side for the harness to depend on.
3. **The adapter is hand-written,** like the endpoint's: its HTTP, its events and its errors are ours, and it shares the SSE reader. No new dependency: `@google/genai` would be the second run-time dependency of `src/`.
4. **The conversation becomes Interactions steps:**
   - the system prompt's parts, joined by blank lines, as `system_instruction`;
   - a user message as a `user_input` step;
   - a thinking block as a `thought` step, its summary as its `summary` and its signature from the block's provider data;
   - a text block as a `model_output` step, and a tool call as a `function_call` step, its input sent as a JSON object;
   - a tool result as a `function_result` naming its call by `call_id`, with the call's name found from the call. The format has no mark for a result that failed, so a failure is said only in its text, as for the endpoint.
5. **Gemini's rule for reasoning is `always`.** Google's docs say every thought step must go back as it came, and the probe saw one go back under a changed history. The signature rides on the thought, so a tool call carries no provider data of its own.
6. **The stream becomes our events step by step.** A `step.start` opens a block, its deltas add text, summary, signature or arguments, and `step.stop` closes it. The interaction's status gives the stop: `completed` an end, `requires_action` a tool call, `incomplete` the token limit, and anything else "other", in Google's own word. The counts come on `interaction.completed`:
   - input is `total_input_tokens` less `total_cached_tokens`, which are the cache reads;
   - output is `total_output_tokens` and `total_thought_tokens` together, the thoughts also counted as thinking.

   No cache markers are sent, since Gemini caches by itself.
7. **The models offered are those of Google's list that are also in a table the adapter holds,** taken from Google's docs of 2026-11-21: the models the Interactions API serves, in the order the table gives, each with the levels of thinking it takes. A level is sent only when the chosen effort is one the model takes, as `effortFor` decides today. Our `max` and Google's `minimal` have no match. The window and the output limit come from the list. The raw list is still in the log, so what was left out can be seen.
8. **Two settings:** `GEMINI_API_KEY`, a key, without which Gemini is off; and `GEMINI_BASE_URL`, for a proxy or a stand-in, as Anthropic has. `GEMINI_MODEL` is read from the environment only, for the terminal and the probe scripts, as `ANTHROPIC_MODEL` is. The Settings sheet gets a group, "Google Gemini", with a note that Google may use a free key's prompts to improve its products.
9. **The silence limit's default is 60 s,** as for Anthropic: the keep-alives count as something arriving.
10. **Requests go to `/v1beta/interactions`** with `x-goog-api-key`, never the key in the address, and the headers the harness sets on every request ([ADR-0042](0042-the-harness-sets-every-request-header-so-the-log-shows-them-all.md)). No `Api-Revision` header is sent; the probe needed none. An error is read from Interactions' envelope, `{"error": {"message", "code"}}`, its `code` a word. A 429 or a 5xx is tried again, as for every provider (`isPassingStatus`).

## Options considered

| Option                                            | For                                                                                                                            | Against                                                                                                                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **The Interactions API, `store: false` (chosen)** | Google's recommended API; its stream opens and closes each step, as Anthropic's and ours do; keep-alives; new models land here | Stores by default, so one forgotten field leaves the conversation with Google; its docs contradict themselves in places (beta or not, the result's shape) |
| generateContent                                   | Stores nothing, ever; its rules for signatures are written out                                                                 | Called legacy; no step boundaries, so a fold with state; signatures sit on calls and empty parts; silent for minutes while the model works                |
| The endpoint, at Google's compatible address      | No new adapter                                                                                                                 | Takes the endpoint's one slot from the owner's server; drops the signatures Gemini 3 needs; a translation of a translation                                |
| Google's SDK, `@google/genai`                     | Google keeps it up to date                                                                                                     | A second run-time dependency for `src/`; hides the wire the harness exists to show                                                                        |

## Consequences

- **A third adapter in `src/providers/gemini/`,** and `CLAUDE.md`'s conventions name its HTTP and SSE parsing among what is hand-written on purpose.
- **A table of models to keep up.** A model Google adds is not offered until the table names it, and a level Google adds is not asked for.
- **The thinking a user sees may be empty.** With no summaries, a thought shows only that the model thought, as an Anthropic thought whose display is omitted does.
- **A key on the free tier sends the owner's code to a service that may learn from it.** The sheet says so; the choice of key is the owner's.
- **One sample decided decision 5.** If Gemini later refuses a thought under a changed history, the rule becomes `while_unchanged`, as Anthropic's is.

## Revisit when

- A thought is refused after the history changed, or a summary turns out to need asking for some other way.
- Google gives levels in its list, or the table falls behind it.
- The Interactions API leaves beta under `/v1/`, or starts to need `Api-Revision`.
- How Gemini says a request is too long for its window is seen; until then, such a refusal is an ordinary error.
- The owner wants generateContent too, for a model the Interactions API does not serve.
