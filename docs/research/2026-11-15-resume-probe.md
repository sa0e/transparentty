# Resume and the tools rule, live on Anthropic

One live run on 2026-11-15, Milestone 8's increment 3, the live check of resume ([ADR-0027](../adr/0027-a-session-is-the-event-log-on-disk-resumed-by-appending.md), decision 12; [ADR-0029](../adr/0029-a-conversations-model-is-chosen-from-its-providers-own-list.md)). The owner approved it beforehand, to run once a dry run of both parts passed, about 9 requests and under 25 cents, and approved a re-run of the program's first turn when it came back without reasoning. Ten billed requests went to the Anthropic Messages API with the owner's key, and the program asked each provider for its list of models at each of its four starts, which costs nothing.

- **Model:** `claude-opus-5-5`, API version `2026-10-21`, and one request to `claude-haiku-4-5-20251001`. Thinking was set as the program sets it (`adaptive`, `summarized`), with no effort set; Haiku 4.5 was asked for none, as ADR-0029 decided.
- **Tools offered:** the program's own eight, on every request, built as the program builds them. Nothing ran a tool.
- **Part 1, the program:** the real program in serve mode, given the owner's key by `--env-file` (so `.env` was not read), with a port, a token and a sessions folder of its own in the session's scratch folder, driven by a throwaway script and, for opening the session, the built-in browser. Its session files stay in the scratch folder: they hold the owner's local server's model names.
- **Part 2, the probe:** `scripts/probe-resume.ts`. What it sends, and how it reads and judges the answers, is built and tested in `scripts/probe-resume-plan.ts`, on C3's (`scripts/probe-edits-plan.ts`). Every request was built by the program's own wire builder.
- **Raw results:** [`2026-11-15-resume-probe.json`](2026-11-15-resume-probe.json) holds the probe's request bodies, what each response said, and each probe's verdict. Signatures are replaced by their length. No header was written anywhere.
- **Dry run:** both parts against throwaway stand-ins first. All five probe requests went out with the tools and headers planned and the file was clean; the program's four turns ran, run B sent the stand-in's reasoning back, and run C left it out as `tools_changed`.

Everything below was seen once, on one account.

## Part 2: does a change in the tools break earlier reasoning?

One turn: "Is 391 a prime number? Answer in one sentence." It reasoned ("I'm checking whether 391 is prime, and it factors as 17 × 23, so it isn't.", signature of 832 characters) and answered "No, 391 isn't a prime number, because it equals 17 × 23." (2,135 in, 43 out). Each probe sent that turn back, reasoning kept, then "Say that in five words.".

| #   | What was sent                               | Check             | Status | What the provider said                    | The rule predicted | In / out  |
| --- | ------------------------------------------- | ----------------- | ------ | ----------------------------------------- | ------------------ | --------- |
| R1  | The same tools                              | asks for the list | 200    | Nothing dropped                           | The same           | 2189 / 13 |
| R2  | The same tools in reverse order             | asks for the list | 200    | Nothing dropped                           | The same           | 2189 / 14 |
| R3  | `run_command`'s time limit 300 s, not 120 s | asks for the list | 200    | Dropped `messages.1.content.0`            | The same           | 2170 / 14 |
| R4  | As R3                                       | nothing set       | 400    | Refused: the block's signature is invalid | A refusal          | –         |

R4's error, as it came: "messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation. Remove the block, or set `thinking.block_binding.prefix_mismatch_behavior` to "drop_block". That setting requires the `thinking-binding-controls-2026-08-01` value in the `anthropic-beta` header. The `tools` list differs from the one this block was created with."

## Part 1: resume through the program

| Run | What happened                                                                                     | Request                                                           | In / out  |
| --- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | --------- |
| A   | "Is 391 a prime number? Answer in one sentence." on Opus 5.5; the program stopped                 | Accepted; **the reply held no reasoning**                         | 2135 / 24 |
| B   | Started again; the session opened from its tab in the built-in browser; "Say that in five words." | Accepted, three messages, no reasoning to send back               | 2168 / 14 |
| C   | Started with `TRANSPARENTTY_COMMAND_SECONDS=300`; opened by `open_session`; one more prompt       | Accepted, five messages, nothing left out (there was nothing)     | 2192 / 9  |
| C   | A new conversation on Claude Haiku 4.5, asked for no reasoning                                    | Accepted; the request had no `thinking` field                     | 1923 / 35 |
| A'  | A fresh session: "Find the two prime factors of 3599. Answer in one sentence."                    | Accepted; again no reasoning (`thinkingTokens: 0`); stopped there | 2138 / 43 |

At each of the four starts the program asked both providers for their models: Anthropic listed 14, the owner's local server 5.

## What it means

- **The tools rule of increment 2c is right, on both sides.** A changed tool description is a change before every reasoning block: the provider drops the block when asked to (R3) and refuses the request otherwise (R4), and its error names the tools list as the cause. The same tools in another order are no change (R2), so comparing them sorted by name, as `toolsKey` does, is right. Nothing in the code changes.
- **This account enforces the check for a change in the tools,** as C1 found for an edited message.
- **A request to a model that takes no adaptive thinking, sent with no `thinking` field, is accepted** (Haiku 4.5). ADR-0029's decision 3 holds.
- **The program's own asking for the lists works live,** on both providers, at every start; until now it had been tried offline only.
- **Sending signed reasoning back after the program stopped and started again was not exercised.** In both of the program's first turns Opus chose not to reason, while the probe's identical first question did reason; with adaptive thinking the model decides, and nothing the program sends asks it to. What remains untried is narrow: the probe showed a signed block accepted in a later, separate request, and the dry run showed the program's session file carrying a block's provider data through a restart and sending it back. A live try needs a turn that reasons, which effort or a harder prompt makes likelier and nothing makes certain.

## Also seen

- The eight tools cost about 2,100 input tokens on Opus 5.5 (2,135 for a one-line prompt) and 1,923 on Haiku 4.5, whose tokenizer differs.
- R3's request counted 19 tokens fewer than R1's: the dropped reasoning.

## Cost

10 billed requests: 17,316 input and 174 output tokens on Opus 5.5 (the probe's 8,683 and 84; the program's 8,633 and 90), and 1,923 and 35 on Haiku 4.5. At $4 and $20 per million for Opus 5.5 (the claude-api skill's price table), that is about 7 cents; Haiku 4.5's price is not in that table, and at about a fifth of Opus's (my memory) it adds well under a cent. **About 7 cents in all,** against an estimate of 15.
