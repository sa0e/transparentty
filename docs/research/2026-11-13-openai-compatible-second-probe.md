# The OpenAI-compatible endpoint, asked a second time

One run on 2026-11-13, Milestone 4's first increment ([ADR-0022](../adr/0022-a-second-provider-chosen-per-conversation.md)). The [first probe](2026-11-12-openai-compatible-probe.md) kept summaries of each stream; this one keeps the order of the chunks, and asks four questions the design left open.

- **Endpoint:** the owner's server on their local network, where nothing is billed. It lists five models.
- **Model:** `unsloth/Qwen3.6-35B-A3B-MTP-GGUF`, the first listed, as last time. The chunks carry `system_fingerprint: "b12209-…"`; my guess, not checked, is that the server is llama.cpp.
- **Script:** `scripts/probe-openai-second.ts`; what it sends and how it reads the answers is built and tested in `scripts/probe-openai-second-plan.ts`.
- **Raw results:** [`2026-11-13-openai-compatible-second-probe.json`](2026-11-13-openai-compatible-second-probe.json), bodies only, ids replaced by placeholders.
- **Recordings:** `test/fixtures/openai-compatible/stream-reasoning.sse` (request A) and `stream-tool-call.sse` (request T1), for increment 4's tests.

Everything below was seen once, on one server, with one model.

## The requests

| #       | What was sent                                                     | Status | Chunks, in the order they came                                 | Answer                           |
| ------- | ----------------------------------------------------------------- | ------ | -------------------------------------------------------------- | -------------------------------- |
| A       | "Say hi in five words.", counts asked for                         | 200    | role, reasoning ×2,489, text ×7, finish `stop`, usage          | "Hi, how are you today?"         |
| S1      | "What is a monad? Answer in one sentence."                        | 200    | role, reasoning ×383, text ×37, finish `stop`, usage           | A sentence of 225 characters     |
| R1      | S1 sent back **with** its reasoning, then a second prompt; cap 16 | 200    | role, reasoning ×16, finish `length`, usage                    | 84 input tokens                  |
| R2      | The same **without** the reasoning                                | 200    | the same                                                       | 84 input tokens                  |
| T1      | "What time is it in Oslo? Use the tool.", one made-up tool        | 200    | role, reasoning ×428, tool call ×6, finish `tool_calls`, usage | `get_time({"city":"Oslo"})`      |
| T2      | T1's call answered with a made-up result                          | 200    | role, reasoning ×50, text ×12, finish `stop`, usage            | "It is currently 14:05 in Oslo." |
| C1 + C2 | "Count from 1 to 20, separated by spaces." twice at once; cap 300 | 200    | role, reasoning ×283 and ×278, text, finish `length`, usage    | Both ended within 1.6 s          |

## The answers

**Where a reply starts.** Only the first chunk carries `delta.role`, in all eight streams. After it the reasoning comes, then the text, each in one unbroken run. Reasoning never came back after text. The reply's end is `finish_reason`, then a last chunk with the counts and no choices, then `data: [DONE]`.

**Whether the server counts earlier reasoning as input: it does not.** R1 sent back 1,776 characters of reasoning that R2 left out, and the server counted 84 input tokens for both. It also reused 80 of R2's 84 tokens from its cache, which it could do only if R2's prompt began the same way R1's did. So the reasoning was dropped before the model saw it. My reading, not checked: the model's chat template removes earlier turns' reasoning. By ADR-0022's decision 4, this provider's rule is **never sent back**.

**What a tool call looks like.** The model reasons, then streams one call in `delta.tool_calls`, each piece naming its call by `index`. The first piece carries the call's `id`, `type` and `function.name`, and the arguments arrive as text split anywhere (`{`, `"city":"`, `Os`…). The reply ends with `finish_reason: "tool_calls"`. The call's id is a random string of 32 letters and digits, with no prefix. Answered in T2 with an assistant message carrying `tool_calls` and a `tool` message carrying the result, the model replied with the result in a sentence.

**Two requests at once are answered together.** C1 and C2 were sent at the same moment. Each produced 300 tokens and they ended 1.53 s and 1.43 s after being sent. S1 alone produced 441 tokens in 1.75 s, so one after the other would have taken about 3 s. The server has more than one slot.

## Also seen

- **Token counts** came on the last chunk, as `prompt_tokens`, `completion_tokens` and `total_tokens`, with `prompt_tokens_details.cached_tokens`, a cache count the server reports on its own.
- **The reasoning count is not reported truthfully:** `completion_tokens_details.reasoning_tokens` was 0 in every reply, all of which reasoned. Increment 4 should not show it as a count of reasoning.
- **The first byte of the first request took 2 s; every later one took under 70 ms.** The model was loaded already, so the 2 s is the server's own start-up for the first request, a guess. A model that has to load would take longer.
- **The server writes chunks in two layouts.** In request A each chunk starts with `id` and a reasoning chunk carries `"content": ""`. In T1 each chunk starts with `choices`, carries `system_fingerprint`, and the first chunk has `"content": null`. The fold must treat an empty string and `null` as nothing.
- **A model that reasons is slow to say little:** 2,596 tokens of reasoning for "Say hi in five words.", which makes request A's recording 516 kB, 2,500 chunks. The tool call's recording is 118 kB.

## What it means for the design

| Question in ADR-0022                     | Answer                                                                                        |
| ---------------------------------------- | --------------------------------------------------------------------------------------------- |
| Where does the fold see a reply start?   | At the chunk with `delta.role`; its state needs only whether that came and which part is open |
| Can reasoning follow text?               | Not seen. The fold should still handle it, by opening a new block                             |
| This provider's rule for reasoning       | **Never sent back**: the server drops it anyway                                               |
| Token counts                             | Present when asked for; the reasoning count is not to be trusted                              |
| Tool calls (Milestone 5)                 | Streamed by `index`, arguments split anywhere, an id with no prefix; a result is accepted     |
| Several conversations on the local model | Answered at the same time                                                                     |

## Not learned

- How long a model takes to load before its first byte, since the model was loaded.
- What a refusal looks like; the first probe found that the server ignores a model's name.
- Two tool calls in one reply, and a tool call with no reasoning before it.
- The other four models, and any hosted OpenAI-compatible endpoint.
