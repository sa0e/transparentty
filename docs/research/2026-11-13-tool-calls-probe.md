# Tool calls, asked of both providers

One run on 2026-11-13, Milestone 5's first increment ([ADR-0023](../adr/0023-tools-run-in-a-loop-with-a-limit-checked-by-our-own-schema-builder.md)). Both providers were offered the same made-up tool, `clock`, shaped like the one increment 4 builds: an optional `zone`, an IANA time zone. Nothing ran it; every call was answered with a made-up time.

- **Anthropic:** `claude-opus-5-5`, API version `2026-10-21`, thinking set as the program sets it (`adaptive`, `summarized`). Seven requests, approved by the owner beforehand once the dry run passed: 2,714 input and 440 output tokens in all.
- **The endpoint:** the owner's server on their local network, where nothing is billed, model `unsloth/Qwen3.6-35B-A3B-MTP-GGUF`. Five requests.
- **Script:** `scripts/probe-tools.ts anthropic|endpoint`; what it sends and how it reads the answers is built and tested in `scripts/probe-tools-plan.ts`.
- **Raw results:** [`…-anthropic.json`](2026-11-13-tool-calls-probe-anthropic.json) and [`…-endpoint.json`](2026-11-13-tool-calls-probe-endpoint.json), bodies only. Signatures are replaced by their length, and the providers' ids by placeholders that keep their shape (`toolu_<1>`, `<id 1, 32 characters>`); the ids the probe made up itself are kept. Two call ids quoted inside A5's error message slipped through the first redaction and were replaced afterwards, in the order the message lists them; the script was fixed and tested for it.
- **Recordings:** `test/fixtures/anthropic/stream-tool-calls-two-cities.sse` (A1), `anthropic/stream-after-tool-results.sse` (A2) and `openai-compatible/stream-tool-calls-two-cities.sse` (E1), for increment 2's tests.

The endpoint part ran twice. The first run's results file named every request by a placeholder, the bug that the id renaming took the probe's own `id` field. It was fixed and the part run again; only the second run is kept. Its answers had the same shapes, except that E4 and E5 ended on three chunks of text in the first run and on reasoning alone in the second.

Everything below was seen once, with one model of each provider.

## The requests

| #   | What was sent                                                                      | Status | What came back                                                               |
| --- | ---------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------- |
| A1  | "What time is it in Oslo and in Tokyo? Use the tool.", the clock offered           | 200    | Two `tool_use` blocks and **no reasoning**; stop `tool_use`; 419 in, 106 out |
| A2  | A1's reply sent back whole, a made-up result for each call                         | 200    | Reasoning, then the answer with both times; stop `end_turn`; 605 in, 131 out |
| A3  | A2 with A1's reasoning left out; cap 64                                            | 200    | The same request as A2, since A1 had no reasoning; stop `max_tokens`         |
| A4  | A2 with the first result marked `is_error`                                         | 200    | Reasoning, then the same call again for Oslo; stop `tool_use`                |
| A5  | A1's calls followed by a plain prompt, no results; cap 64                          | 400    | Refused: the calls have no results                                           |
| A6  | A result whose call is not in the conversation; cap 64                             | 400    | Refused: the result has no call                                              |
| A7  | A call with an id of the endpoint's shape and no reasoning, and its result; cap 64 | 200    | Answered in text with the made-up time; stop `end_turn`                      |
| E1  | A1's prompt, the clock offered                                                     | 200    | role, reasoning ×130, tool calls ×16, finish `tool_calls`: two calls         |
| E2  | E1's calls answered, a `tool` message for each                                     | 200    | role, reasoning ×81, text ×38, finish `stop`: both times in a sentence       |
| E3  | E1 with `chat_template_kwargs: {enable_thinking: false}`                           | 200    | role, tool calls ×16, finish `tool_calls`: the same two calls, no reasoning  |
| E4  | A call with an id of Anthropic's shape, and its result; cap 64                     | 200    | Reasoning about the result until the cap                                     |
| E5  | A result whose call is not in the conversation; cap 64                             | 200    | Reasoning that takes the result as its own call's, until the cap             |

## The answers

**What a call looks like in Anthropic's stream.** A block of its own: `content_block_start` carries `type: "tool_use"`, the `id` (`toolu_` and 24 letters and digits), the `name`, an empty `input: {}`, and a field not seen before, `caller: {"type": "direct"}`. The input then arrives as `input_json_delta` pieces of JSON text, the first of them empty, split anywhere (`{"zone"`, `: "Euro`, `pe/Oslo`, `"}`), five and four pieces. The block ends with `content_block_stop`, and the reply with `stop_reason: "tool_use"`. A2 sent the blocks back with `caller` in them and was accepted.

**What a call looks like in the endpoint's stream,** as the second probe found, now with two: every piece names its call by `index`; the first piece of each carries the `id` (32 letters and digits), `type`, `function.name` and `{` as the first of the arguments, and seven more pieces follow. All of index 0's pieces came before index 1's.

**Two calls in one reply: both providers made them.** Anthropic as two blocks at index 0 and 1, the endpoint by `index` 0 and 1. Neither interleaved the two calls' pieces.

**Reasoning does not always come first.** Anthropic's A1 reasoned not at all before its two calls, with thinking on and set to adaptive; it reasoned before its answer in A2 and before calling again in A4. The endpoint reasoned before its calls unless asked not to; with `chat_template_kwargs: {enable_thinking: false}`, which the server honours, the reply was `role` and then the calls. So a reply can begin with a call, on both providers.

**The round trip is accepted on both.** A2 and E2 answered with the made-up times in a sentence.

**Anthropic refuses a call without its result, and a result without its call; the endpoint refuses neither.** A5: "`tool_use` ids were found without `tool_result` blocks immediately after: toolu_<1>, toolu_<2>. Each `tool_use` block must have a corresponding `tool_result` block in the next message." A6: "unexpected `tool_use_id` found in `tool_result` blocks: toolu_01NotInThisConversation. Each `tool_result` block must have a corresponding `tool_use` block in the previous message." The endpoint took E5's result for a call that was never made, and its model reasoned "I used the `clock` tool with the timezone 'Europe/Oslo'": it took the result as its own.

**An error result made Anthropic's model try again.** A4's reasoning: "The Oslo attempt didn't work, so I'm going to retry it once more before deciding whether to work it out from scratch." It then called the clock for Oslo a second time. The endpoint's format has no mark for an error; a result is only its text, so it was not tried there.

**A round another model began is accepted, both ways.** Anthropic took A7, an assistant message holding only a call with a 32-character id and no reasoning, followed by its result, with thinking on, and answered. The endpoint took E4, a call with a `toolu_` id.

## Also seen

- **Offering one tool costs input.** A1 counted 419 input tokens for a one-line prompt; the probes of 2026-11-12 counted 23 for a one-line prompt with no tool. The difference, about 400 tokens, is the tool and whatever Anthropic adds when tools are offered. A rough comparison across two prompts.
- **A reply cut off while reasoning ended with a second reasoning block** in A3: after 132 characters of reasoning, a block that read "This part of the response was interrupted before it finished." Seen once, with a cap of 64.
- **Anthropic's `message_start` carries fields not seen before:** `container`, `stop_details` and `diagnostics`, all `null` here.
- **The endpoint reports cached input:** `prompt_tokens_details.cached_tokens` was 281 to 301 of 305 to 420.

## What it means for the design

| Question in ADR-0023                        | Answer                                                                                                                      |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| A call in core's stream (increment 2)       | A block with a delta for its input, as decided; both providers send the input as text in pieces, parsed once at the end     |
| Does reasoning come before a call?          | Not always, on either provider: a reply can begin with a call, and the endpoint's fold must open one as the first part      |
| Two calls in one reply                      | Both providers, one after the other; the readers should still not assume it                                                 |
| The round trip (increment 5)                | Accepted on both. Anthropic's `caller` field goes back with its block                                                       |
| A call kept with its result (item 15)       | The harness must do it: Anthropic refuses a broken pair, and the endpoint takes one and lets its model believe it           |
| Error results (item 9)                      | Anthropic's model calls again after one, so the limit of rounds matters. The endpoint has no error mark: its result is text |
| A call passed to another provider (item 16) | Accepted both ways, ids of either shape, and on Anthropic with no reasoning before the call                                 |

## Not learned

- **Reasoning left out before Anthropic's own call.** A3 was meant to ask it, but A1 had no reasoning to leave out, so A3 sent what A2 sent. A7 shows that a call with no reasoning before it is accepted, and the wire carries nothing that tells a dropped block from one never written; my reading is that leaving it out is accepted. A later thinking block written with it in view would no longer fit, which the selection already handles. Not tried.
- Pieces of two calls interleaved, which neither provider did.
- What the endpoint's model does with a result that says it failed.
- A call that the model makes with input that does not fit the schema.
- `tool_choice` and turning off several calls in one reply; current models are known to refuse a forced choice.
