# What the provider does with an edited item

One live run on 2026-11-14, C3's first increment ([ADR-0024](../adr/0024-an-edit-is-a-new-version-of-an-item-made-between-turns.md), decision 11). Ten requests went to the Anthropic Messages API with the owner's key: three built a conversation, and seven probed it. The owner approved the run beforehand, with its prompts and estimated cost, to go ahead once the dry run passed. It passed.

- **Model:** `claude-opus-5-5`, API version `2026-10-21`. Thinking was set as the program sets it (`adaptive`, `summarized`), with no effort set.
- **Tools offered:** the program's own clock and timer, on every request, as the program offers them. Nothing ran a tool. The call was answered with a made-up time in the clock's own format.
- **Script:** `scripts/probe-edits.ts`. What it sends, and how it reads and judges the answers, is built and tested in `scripts/probe-edits-plan.ts`. Every request was built by the program's own wire builder (`toMessagesRequest`), so its bytes are the program's apart from the edit, the reasoning left out, and the control on the probes that ask for the provider's list.
- **Raw results:** [`2026-11-14-edits-probe.json`](2026-11-14-edits-probe.json) holds the request bodies, what each response said, and each probe's verdict. Signatures are replaced by their length and the call's id by `toolu_<1>`. No header was written anywhere.
- **Dry run:** a throwaway stand-in in the session's scratch folder answered with the three recordings in `test/fixtures/anthropic/`, in turn. All ten requests went out and the file was clean. The stand-in sends no list, so the four probes that ask for one said so, as expected.

Everything below was seen once, on one account, with one model.

## The conversation

| Wire message | What it held                                                                                                                                                                  |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0            | "Is 391 a prime number? Answer in one sentence."                                                                                                                              |
| 1            | Reasoning of 76 characters (signature of 1,040), then "No, 391 is not prime, because it equals 17 × 23."                                                                      |
| 2            | "What time is it in Oslo? Use the clock, then say in one sentence whether the shops there are likely open."                                                                   |
| 3            | One call, `clock` with `{"zone": "Europe/Oslo"}`, and **no reasoning before it**                                                                                              |
| 4            | The made-up result, "2026-11-14T14:05:09+01:00 (Saturday, Europe/Oslo)"                                                                                                       |
| 5            | Reasoning of 144 characters (signature of 832), then "It's 14:05 on Saturday in Oslo, so most shops are probably open, since many stay open until around 18:00 on Saturdays." |

Each probe ended with "Say that in five words." and was capped at 64 output tokens. Each edit replaced the whole text of one block:

- **The prompt (message 2):** "shops" became "museums".
- **The first reply's text (message 1):** it became "No: 391 is 17 times 23."
- **The result (message 4):** it was cut down to "14:05 in Oslo".

"Asks for the list" means the probe sent the beta header `thinking-binding-controls-2026-08-01` with `prefix_mismatch_behavior: "drop_block"`. "Nothing set" means it is the request the program will send.

## The answers

| #   | What was sent                                         | Check             | Status | What the provider said         | The rule predicted | In / out |
| --- | ----------------------------------------------------- | ----------------- | ------ | ------------------------------ | ------------------ | -------- |
| E1  | Nothing edited, every reasoning block kept            | asks for the list | 200    | Nothing dropped                | The same           | 867 / 13 |
| E2  | The prompt edited, every reasoning block kept         | asks for the list | 200    | Dropped `messages.5.content.0` | The same           | 820 / 64 |
| E3  | The prompt edited, the reasoning after it left out    | nothing set       | 200    | A reply, cut off at 64         | Accepted           | 822 / 64 |
| E4  | The reply's text edited, every reasoning block kept   | asks for the list | 200    | Dropped `messages.5.content.0` | The same           | 812 / 16 |
| E5  | The reply's text edited, the reasoning after left out | nothing set       | 200    | A reply                        | Accepted           | 814 / 17 |
| E6  | The result cut down, every reasoning block kept       | asks for the list | 200    | Dropped `messages.5.content.0` | The same           | 797 / 64 |
| E7  | The result cut down, the reasoning after it left out  | nothing set       | 200    | A reply, cut off at 64         | Accepted           | 799 / 64 |

Every drop carried the reason `prefix_binding_mismatch`. As in C1's run, the list arrived on the `message_start` record, inside its `message`.

## What it means

1. **To the provider, an edit is a break like a removal.** Each of the three edits made it drop the reasoning written after the edit, for the same reason C1's removals did. ADR-0024's decision 5 holds: giving an edit a new id is enough for the rule to see it.
2. **What the selection will send after an edit is accepted with nothing set,** for all three kinds (E3, E5, E7). Leaving the later reasoning out is enough, as C1's probe 9 showed for a removal.
3. **Reasoning still fits when only the text after it, in its own reply, is edited** (E4: `messages.1.content.0` was not dropped). The rule judges a block only by what came before it, and that is right for an edit too. C1's probe 4 showed the same for a text that was removed.
4. **A tool result is bound like any other text** (E6). Cutting it costs the reasoning written after it, and nothing written before it.
5. **Offering tools and replaying a round of them changes nothing** (E1). Nothing was dropped when nothing was edited.
6. **Increment 2 is empty.** Neither what the program sends nor the rule for reasoning needs to change before editing is built in core.

## Also seen

- **A dropped block is not counted as input, and a replayed one is.** E1 counted 867 tokens. E2 counted 820: there the provider dropped the last reasoning block, and the prompt changed by one word. So that block was about 47 tokens.
- **Each probe that set nothing counted 2 input tokens more than its twin that set the control:** 822 against 820, 814 against 812, and 799 against 797. This is not explained. My guess: the setting causes it, not who left the block out, because in C1's run the two counts were equal under the same setting.
- **Offering the program's two tools costs about 580 input tokens.** Turn 1 counted 591 for a one-line prompt; C1's run counted 23 for a one-line prompt with no tools.
- **The model did not reason before its call** (turn 2). That matches Milestone 5's probe and live run.
- **Four probes ran to the cap of 64:** E2, E3, E6 and E7, the ones whose edit changed the tool turn. E1, E4 and E5 answered in 13 to 17 tokens. Why is not known. My guess: the model reasoned about a prompt or a result that no longer matched the reply written after it. Each held one content block; the script did not record its kind.

## Not tried

- **Reasoning in the reply that makes a call:** turn 2 had none, so no probe had a block between the edited prompt and the round.
- **A reply written while an item was edited, followed by the original put back.** The owner was offered this and did not choose it. To the provider it is one more change before a block.
- **An edited result of a run that failed** (`is_error`).
- **Several edits at once**, a thinking block removed from the middle, the token-counting endpoint, another model, another account. The OpenAI-compatible endpoint never takes reasoning back.

## Cost

All ten requests together counted 7,757 input and 492 output tokens; this time the script added up every one. At the listed $4 and $20 per million (the claude-api skill's price table), that is about 4.1 cents. The run was approved at about 6 cents, with a limit of 15. It took 17 seconds.
