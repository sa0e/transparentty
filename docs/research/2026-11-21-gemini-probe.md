# Google's Gemini API, asked before its provider

One run on 2026-11-21, before the Gemini provider's ADR. Its question was which of Google's two APIs the provider should speak. The Interactions API is the one Google recommends and the owner leaned toward, if a tool round works through it with nothing stored on Google's side. generateContent is the older one, which Google calls legacy but fully supported.

- **Model:** `gemini-3.8-flash`, on the owner's key. Every reply says `service_tier: "standard"`; which tier the key is on was not checked.
- **Script:** `scripts/probe-gemini.ts`. What it sends and how it reads the answers is built and tested in `scripts/probe-gemini-plan.ts`. The prompts were made up.
- **Raw results:** [`2026-11-21-gemini-probe.json`](2026-11-21-gemini-probe.json). It holds bodies only. Google's ids are replaced by placeholders, and each signature is cut to its length.
- **Recordings:** `test/fixtures/gemini/interactions-tool-call.sse` (request I1) and `generate-tool-call.sse` (request G1), for the provider's tests.
- **Cost:** seven requests and one list of models, about 1,300 tokens in all. I4 was sent once more by hand, to see its whole error body; it was refused, so nothing was billed.

Everything below was seen once, with one model.

## The requests

| #   | API             | What was sent                                                                          | Status | Records, in the order they came                                                                                  | Answer                                                   | First byte / end |
| --- | --------------- | -------------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ---------------- |
| I1  | Interactions    | "What time is it in Oslo? Use the tool.", one made-up tool, `store: false`             | 200    | 3 keep-alives, created, status, a thought holding only a signature, a function call, completed `requires_action` | `get_time({"city":"Oslo","days_ahead":0})`               | 15.1 s / 52.6 s  |
| I2  | Interactions    | I1's steps sent back whole with the call's result; nothing stored, no earlier id named | 200    | created, status, a thought holding only a signature, the answer's text, completed `completed`                    | "The current time in Oslo is 14:05 (2:05 PM)."           | 15.1 s / 17.4 s  |
| I3  | Interactions    | The same, with the first prompt reworded                                               | 200    | the same                                                                                                         | "The current time in Oslo is 14:05."                     | 15.1 s / 44.4 s  |
| I4  | Interactions    | "Say hi in five words." at thinking level `xhigh`                                      | 400    | none                                                                                                             | Refused: the level "is not supported for this model"     | 0.1 s            |
| G1  | generateContent | The same prompt and tool, the tool's input as `parametersJsonSchema`                   | 200    | the call carrying a signature, with counts; an empty text part with finish `STOP` and counts                     | The same call                                            | 117.9 s / 118 s  |
| G2  | generateContent | G1's parts sent back as they came, with the call's result                              | 200    | the answer's text with counts; an empty text part carrying a signature, finish `STOP`, counts                    | "The current time in Oslo is 14:05 (2:05 PM)."           | 27.6 s           |
| G3  | generateContent | The same, with every signature taken out                                               | 400    | none                                                                                                             | Refused: "Function call is missing a thought_signature…" | 0.1 s            |

## The answers

**A tool round works through Interactions with nothing stored.** I2's input was the whole conversation as steps:

- the user's prompt;
- I1's thought, holding only its signature;
- I1's function call;
- a `function_result` naming the call by `call_id`.

It was sent with `store: false` and no `previous_interaction_id`. The model answered with the result. With `store: false`, neither `interaction.created` nor `interaction.completed` carries an id, so there is nothing to point back to. Sending the conversation whole each time is how the harness already works with Anthropic, so this was the condition the owner's lean waited on, and it holds.

**A signature was still taken after an earlier message changed.** I3 reworded the first prompt and sent I1's thought and call back unchanged, and was answered. Anthropic refuses this unless told otherwise (the [edited-history probe](2026-11-12-edited-history-probe.md)). My reading, not checked: Gemini checks that a signature is there and well formed, not what it was written under. Whether the model reasons worse from such a thought cannot be seen from here.

**A level the model does not take is refused, not changed to another.** I4 was refused with a 400 naming the level. Google's list of models says whether a model thinks (`thinking: true`), but not which levels it takes, so the adapter has to know before it asks. Google's docs list low, medium and high for this model.

**generateContent refuses a function call without its signature,** as Google's docs say. G3's error names the call as `default_api:get_time` at "position 2", its index in `contents`.

## Also seen

- **No thought summaries.** Interactions had `thinking_summaries: "auto"` and generateContent had `includeThoughts: true`, yet neither brought a summary. Every thought step held only a signature, and G1 had no thought part. The thoughts were short: 18 to 74 tokens. Whether a longer thought brings a summary is not known; a harder prompt would tell. Until then, the page could show that the model thought, but not what it thought.
- **Interactions sends keep-alives; generateContent sends nothing while it works.**
  - I1's stream began with three `: keep-alive` comments before its first event.
  - Every Interactions request's first byte came at 15.06 to 15.07 s. My reading: a keep-alive every 15 s.
  - G1 sent nothing for 117.9 s, then its whole reply.
  - Our silence watch counts a keep-alive as something arriving (`src/core/silence.ts`). So an Interactions call stays alive under a 60-second limit, while G1 would have been ended at 60 s.
- **Slow.** Replies of under 100 output tokens took 17 to 118 s. My guess, not checked: the free tier's queue, or a busy day.
- **Each event is named twice:** in its `event:` line and in its data's `event_type`. The stream ends with `event: done` and `data: [DONE]`.
- **The call's arguments came in one piece:** `step.start` gave `arguments: {}`, then a single `arguments_delta` held the whole JSON text. That is one sample; Google's docs say they may come in pieces.
- **The JSON Schema was taken by both APIs:** as `parameters` in Interactions and as `parametersJsonSchema` in generateContent. It had a required field, `minimum`, and `additionalProperties: false`. Both replies filled the optional `days_ahead` with 0.
- **Token counts.**
  - **Interactions:** only on `interaction.completed`, as `total_tokens`, `total_input_tokens`, `initial_input_tokens`, `total_cached_tokens`, `total_output_tokens`, `total_thought_tokens`, `total_tool_use_tokens` and `input_tokens_by_modality`. The output count leaves the thoughts out: 96 + 23 + 55 = 174.
  - **generateContent:** `usageMetadata` on every chunk, repeating the same values: `promptTokenCount`, `candidatesTokenCount`, `thoughtsTokenCount`, `totalTokenCount`. Here too the thoughts are counted apart: 96 + 23 + 74 = 193.
- **Two error envelopes.**
  - Interactions: `{"error": {"message": "…", "code": "invalid_request"}}`, its `code` a word.
  - generateContent: `{"error": {"code": 400, "message": "…", "status": "INVALID_ARGUMENT"}}`.
- **Where generateContent put its signatures:** on the function call part in G1, and on a last, empty text part in G2.
- **The list of models:** 65, of which 49 can generate content. Those 49 include speech, image, music and robotics models, so "can generate content" alone does not pick the ones a coding agent can use. For `gemini-3.8-flash` the list gives `inputTokenLimit: 1048576`, `outputTokenLimit: 65536` and `thinking: true`.

## What it means for the design

My reading, for the ADR to decide:

- **The Interactions API passes its condition.** Every request sends `store: false`, which a test can hold to and the log can show on every request.
- **A thought step goes back with its signature,** as Google's docs require. The one sample in I3 suggests that a changed history does not refuse it. If a second look agrees, the provider's rule for reasoning is `always`, not Anthropic's `while_unchanged`.
- **Effort levels have to come from a table of Google's docs, or not be offered,** since the list does not give them and a wrong one is refused.
- **The usual 60-second silence limit suits Interactions,** because of its keep-alives.
- **Open:** whether thought summaries ever come, and how the list of models is narrowed to the ones that can work as an agent.
