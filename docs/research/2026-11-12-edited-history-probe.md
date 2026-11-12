# What the provider does with an edited conversation

One live run on 2026-11-12, for milestone C1 ([ADR-0018](../adr/0018-a-removal-is-an-event-and-its-cost-is-shown-before-it-is-made.md)). Thirteen requests to the Anthropic Messages API with the owner's key: two that built a conversation, and eleven probes of it. The owner approved the run beforehand, with its prompts and its estimated cost.

- **Model:** `claude-opus-5-5`, API version `2026-10-21`.
- **Script:** `scripts/probe-edited-history.ts`; what it sends is built and tested in `scripts/probe-plan.ts`.
- **Raw results:** [`2026-11-12-edited-history-probe.json`](2026-11-12-edited-history-probe.json), the request bodies and what each response said. Thinking signatures are replaced by their length. No header was written anywhere.

Everything below was seen once, on one account, with one model. It is not a statement about other models or accounts.

## The conversation

| Turn | Prompt                                                                | Reply                                                       |
| ---- | --------------------------------------------------------------------- | ----------------------------------------------------------- |
| 1    | "What is a monad? Answer in one sentence."                            | A thinking block (signature of 1,512 characters) and a text |
| 2    | "Is every functor a monad? Answer in one sentence, with one example." | A thinking block (signature of 2,416 characters) and a text |

Each probe ends with the prompt "Say that in five words." and was capped at 64 output tokens. A probe that says "nothing set" sends exactly what the harness sends today. The others add the beta header `thinking-binding-controls-2026-08-01` and set `thinking.block_binding.prefix_mismatch_behavior`.

## The answers

| #   | What was sent                                                     | Status | What the provider said                                           |
| --- | ----------------------------------------------------------------- | ------ | ---------------------------------------------------------------- |
| 1   | Two user messages in a row, nothing set                           | 200    | A reply                                                          |
| 2   | A conversation that starts with a reply, nothing set              | 200    | A reply                                                          |
| 3   | Two replies in a row, nothing set                                 | 200    | A reply                                                          |
| 4   | A reply holding only its thinking block, nothing set              | 200    | A reply                                                          |
| 5   | Turn 1 removed, turn 2's thinking replayed, nothing set           | 400    | `invalid_request_error`, the message below                       |
| 6   | The same, with the check set to `error`                           | 400    | The same message without its sentence about the beta header      |
| 7   | The same, with `drop_block`                                       | 200    | Dropped `messages.1.content.0`, reason `prefix_binding_mismatch` |
| 8   | The whole conversation, unchanged, with `drop_block`              | 200    | An empty list                                                    |
| 9   | Turn 1 removed and turn 2's thinking left out by us, `drop_block` | 200    | An empty list                                                    |
| 10  | Turn 2 removed, turn 1's thinking kept, `drop_block`              | 200    | An empty list                                                    |
| 11  | Turn 1's thinking removed, its text kept, `drop_block`            | 200    | An empty list                                                    |

The refusal of probe 5, in full:

```text
messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation. Remove the block, or set `thinking.block_binding.prefix_mismatch_behavior` to "drop_block". That setting requires the `thinking-binding-controls-2026-08-01` value in the `anthropic-beta` header. Content that preceded this block when it was created is missing from this request, starting at `messages.0`.
```

## What it means

1. **What the harness sends today is accepted.** Two user messages in a row, the shape after a failed or cancelled reply, got a reply. The reference bundled with the `claude-api` skill lists messages that do not alternate as a cause of a 400; for this model and API version that did not hold.
2. **None of the four message shapes a removal can leave behind was refused:** a conversation that starts with a reply, two replies in a row, a reply with only its thinking block.
3. **This account enforces the check by default.** Probe 5 set nothing and was refused. A removal that leaves a later thinking block in place makes every request fail, not only lose reasoning. Leaving such blocks out is therefore not optional.
4. **The refusal names the block and where the conversation differs** (`messages.1.content.0`, "starting at `messages.0`"). The harness can show that to the user if it is ever refused.
5. **The provider's list arrives at the start of the stream,** on the `message_start` record, inside its `message`, as `input_transformations`. With the beta header it is there on every response, empty when nothing was dropped.
6. **Our own leaving-out is enough.** With turn 1 removed and turn 2's thinking block taken out by us, the list was empty (probe 9).
7. **The rule of ADR-0018, item 14, held in all four cases tried:** a block whose earlier conversation is unchanged is valid (8), also when something after it is removed (10), and also when an earlier thinking block is removed while everything else stays (11); a block whose earlier conversation changed is not (5, 6, 7).
8. **A dropped block is not counted as input.** Probe 7, where the provider dropped the block, and probe 9, where we left it out, both counted 155 input tokens.
9. **A replayed thinking block costs input tokens.** The whole conversation counted 912 input tokens (8) and 734 without the first thinking block (11), so that block was about 178.

## Not tried

- A thinking block removed from the middle of three or more, which the reference says invalidates the later ones.
- A reply's text removed while a later reply's thinking is kept. By the rule it invalidates that thinking; no probe sent it.
- A reply written while an item was removed, then the item restored (ADR-0018, item 11).
- The token-counting endpoint, which the reference says runs the same check and which is free.
- Tools, a system prompt, another model, another account.

## Cost

The eleven probes counted 2,970 input and 521 output tokens, about 2.2 cents at the listed $4 and $20 per million. The two turns before them were not counted: the script did not add them up, which is fixed for a later run. My estimate for the whole run is between 3 and 4.5 cents; it was approved at about 4, under 10. Whether the two refused requests were billed is not known; they reported no usage.
