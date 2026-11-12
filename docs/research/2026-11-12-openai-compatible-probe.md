# What an OpenAI-compatible endpoint does, asked the same questions

One run on 2026-11-12, after the probe of Anthropic's API the same day ([its answers](2026-11-12-edited-history-probe.md)). The owner asked whether anything specific to one provider was being built into the program, and whether the OpenAI-compatible endpoint in `.env` had ever been tried. It had not. This is the first time.

- **Endpoint:** a host on the owner's local network, where nothing is billed. The owner approved listing its models and, the host being local, probing it with the first model listed.
- **Model:** `unsloth/Qwen3.6-35B-A3B-MTP-GGUF`, the first of five the endpoint listed.
- **Script:** `scripts/probe-openai-compatible.ts`; what it sends is built and tested in `scripts/probe-openai-plan.ts`.
- **Raw results:** [`2026-11-12-openai-compatible-probe.json`](2026-11-12-openai-compatible-probe.json), bodies only. The host's address and the names of the four models that were not probed are left out of it.

Everything below was seen once, on one server, with one model. "OpenAI-compatible" is a family, and another server may answer differently.

## The requests

The same three prompts as the Anthropic probe. Each probe ends with "Say that in five words." and was capped at 64 tokens.

| #   | What was sent                                              | Status | What came back                                    |
| --- | ---------------------------------------------------------- | ------ | ------------------------------------------------- |
| S1  | "What is a monad? Answer in one sentence."                 | 200    | 2,497 characters of reasoning, then a text of 216 |
| S2  | Turn 1 as plain text, then the second prompt               | 200    | 9,985 characters of reasoning, then a text of 242 |
| 1   | Two user messages in a row                                 | 200    | A reply                                           |
| 2   | A conversation that starts with a reply                    | 200    | A reply                                           |
| 3   | Two replies in a row                                       | 200    | A reply                                           |
| 4   | Turn 1 removed, turn 2 as it was                           | 200    | A reply                                           |
| 5   | Turn 1 with its reasoning sent back in `reasoning_content` | 200    | A reply                                           |
| 6   | A model name that does not exist                           | 200    | A reply all the same                              |
| 7   | The first prompt, with `stream_options.include_usage`      | 200    | A last chunk with `usage` and `timings`           |

A first run capped the two turns at 600 tokens. The model spent all of it on reasoning and returned no text, with `finish_reason: "length"`. The cap was raised to 4,000 and the run repeated.

## What a stream looks like here

- Server-sent events with one `data:` line each, a `chat.completion.chunk` object, and `data: [DONE]` at the end.
- A chunk has `choices`, `created`, `id`, `model`, `object`. Its `choices[0].delta` has `role`, `content` and `reasoning_content`.
- **Reasoning arrives as plain text in `reasoning_content`, before the answer, in the same stream.** It carries no signature and nothing else to keep.
- Nothing marks where a part starts or stops. There is text for one field, and then text for the other.
- `finish_reason` was `stop` for a finished reply and `length` for one that hit the cap.
- **Token counts are sent only when asked for,** with `stream_options: {"include_usage": true}`, on a last chunk that has no choices. That chunk counted 64 completion tokens and 0 reasoning tokens for a reply that was all reasoning.
- The cap was accepted as `max_tokens`.

## What it means for the program

Seen beside the Anthropic answers:

| Question                                         | Anthropic, `claude-opus-5-5`                             | This endpoint                                   |
| ------------------------------------------------ | -------------------------------------------------------- | ----------------------------------------------- |
| Is reasoning tied to the conversation before it? | Yes, by a signature; an edit invalidates later reasoning | No. Turn 1 was removed and nothing objected     |
| Must reasoning be sent back, and how?            | Unchanged, with its signature                            | Nothing requires it; sent back, it was accepted |
| Message shapes after a removal                   | All four accepted                                        | All three tried were accepted                   |
| Where a part of a reply starts and stops         | Marked by records of their own                           | Not marked                                      |
| Token counts                                     | Always, at the start and the end of a stream             | Only on request                                 |
| The word for "finished"                          | `end_turn`, `max_tokens`                                 | `stop`, `length`                                |
| A setting for showing reasoning                  | `thinking.display`                                       | None was sent; reasoning came anyway            |

Five things in the program today assume the left column:

1. **Core never sends back reasoning that has no provider data** (`unsigned` in `src/core/selection.ts`). Here no reasoning has any, so none would ever be sent back. Whether it should be is this provider's question, not core's.
2. **The rule C1 is about to add, which reasoning a removal invalidates, is Anthropic's alone.** Here the answer is "none". It belongs behind the provider port.
3. **Core's stream has an event for the start of each block.** Here the adapter would have to make those up, which means remembering that a block is open. Until now an adapter's mapping kept no memory between records; that was a stated principle. It does not survive this endpoint as it stands.
4. **A reply with no token count makes `completeReply` throw.** Here every reply would, unless the adapter asks for the count.
5. **The request names `thinking: "summarized" | "omitted"` in core.** It means nothing here.

## Not learned

- **What a refusal looks like.** The server ignored the model's name and answered with what it had loaded, so the probe for an error got a reply. It also means the model we ask for is not necessarily the one that answers; the probe did not keep the `model` field of the chunks.
- Whether reasoning that is sent back is used or ignored.
- How long the first byte takes when a model has to be loaded first.
- Anything about a hosted endpoint: OpenAI's own, or a router.
- Tools.
