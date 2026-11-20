# A summary in the middle of a turn, probed live

One run on 2026-11-19, A2's third increment ([ADR-0044](../adr/0044-when-the-context-nears-the-window-the-harness-summarizes-the-turn-so-far.md)). The owner approved it beforehand, to go once the dry run passed ("Once the dry run passes"), and chose to include the request whose output limit runs past the window ("Include it"). `scripts/probe-relief.ts` sent eight requests. Each request on Opus 5.5 was built by the program's own wire builder (`opusBodyOf` in `scripts/probe-relief-plan.ts`): the program's tools, today's stock prompt as the system prompt, adaptive thinking summarized, effort high, and the program's two cache markers for 5 minutes. The script answered each read with its own file, so nothing ran a tool.

- **Models:** `claude-opus-5-5` for six requests, and `claude-haiku-4-5-20251001` for two, chosen because its window is 200,000 tokens.
- **Cost:** about 30 cents at the prices of the same day, the script's own sum; the program shows no money.
  - Opus 5.5: about 10 cents.
  - Haiku 4.5: about 20 cents, nearly all of it the 195,973 tokens of the request that ran past the window.
  - The refused request is counted as nothing. Its answer carries no counts, and whether it was billed is not in it.
- **Raw results:** [`2026-11-19-relief-probe.json`](2026-11-19-relief-probe.json): each answer's counts, stop and text (cut at 600 characters, the summary whole), each hope and whether it held, and the two answers increment 1 stood in for.
- **Dry run:** the same script against `scripts/stand-in.ts` on loopback, with a made-up key and no `.env`: all eight sent, the file written, no key or signature in it.

## The conversation

The task: two files, `notes-a.txt` (240 shelves of marbles) and `notes-b.txt` (40 boxes), to be read one at a time, and the one number in both named. That number is 9417.

| Request | Sent                                                              | Answer             | Read  | Written | Out |
| ------- | ----------------------------------------------------------------- | ------------------ | ----- | ------- | --- |
| round 1 | The task                                                          | reads notes-a.txt  | 0     | 4,072   | 53  |
| round 2 | The task, the read and its result                                 | reads notes-b.txt  | 4,072 | 4,859   | 93  |
| summary | All of it, notes-b's result, and a draft of `relief.md` after it  | a summary, in text | 8,931 | 912     | 898 |
| shape A | Task and summary; round 2 without its reasoning; notes-b's result | names 9417         | 4,072 | 1,376   | 366 |
| shape B | Task and summary; round 2 whole; notes-b's result                 | **refused**, 400   |       |         |     |
| shape C | One message: task, summary, notes-b's result as text              | names 9417         | 4,072 | 1,336   | 331 |

Round 2's reply carried reasoning, so shapes A and B differed by it.

## What it shows

- **A round kept without its reasoning is accepted in the middle of a tool round.** Shape A, ADR-0044's plan (decision 10), was answered, and the answer named 9417. The claude-api reference advises that an assistant turn whose results are about to be read "goes back with its thinking intact". The API did not insist on it here.
- **The owner's account runs the history check.** Shape B was refused: "Invalid `signature` in `thinking` block. The block is bound to a different conversation. … Content before this block was rewritten since it was created, first at `messages.0.content.1`." That is the summary's place. So the reasoning written before a summary must be left out, as the selection's rule that compares ids already does.
- **The summary call reads from the cache.** It read all 8,931 tokens that round 2 had read and written. It wrote only what was new, 912 tokens: round 2's reply, notes-b's result and the draft's text. It answered in text, asking for no tool. So decision 7's recommended form holds: the conversation's own request as it stands, with `relief.md` added after the newest results.
- **The summary must stand only for what it replaces.** The draft asked for a summary of all the work so far, so it covered round 2 too. In shape A the model then saw round 2 kept whole after a summary that already held it. Its answer read the kept round as a second look: "I looked at notes-b.txt again just now and it is unchanged." Shape C, whose summary stands for everything, has no such line. Increment 4's `relief.md` should tell the summarizer that the newest round stays whole and is not to be summarized.
- **Anthropic's refusal for length, recorded.** Haiku 4.5, sent 212,509 tokens, answered with a 400: `{"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 212509 tokens > 200000 maximum"},"request_id":"req_<redacted>"}`. Increment 1's reading marks it as longer than the window. Its test now uses these words in place of opencode's.
- **An output limit past the window is not refused.** Haiku 4.5, sent 195,973 tokens and asked for up to 64,000 more, 259,973 in all against a window of 200,000, answered with a 200. So decision 13 holds as far as it goes: the output limit need not be fitted to the room left. The model, though, declined to write the 20,000 numbers it was asked for, "which would exceed my token limit", and ended on its own after 123 tokens (`end_turn`). No cut at the window was seen, and increment 1's test of one keeps its stand-in.

## Not tried

- **A real cut at the window**, `model_context_window_exceeded`, on any model.
- **Relief more than once in a turn**, or a kept round of several calls.
- **The `drop_block` setting** (beta `thinking-binding-controls-2026-08-01`), which would have let shape B through.
- **An account without the history check**, where shape B would most likely pass (a guess).
- **The local server**, whose reasoning is never sent back (ADR-0022), so none of these shapes' differences reach it.
