# Milestone 11's rationing and summaries, live

One run on 2026-11-16, Milestone 11's fifth increment ([ADR-0032](../adr/0032-tool-results-are-rationed-as-edits-and-old-turns-summarized.md)), in the owner's run to Milestone 11, which pre-approved billed runs under $1 in all once their dry run passed. The real program ran in serve mode inside a scratch project with a file of settings, `big.txt`: 161 lines, 7,573 bytes, all comments but one line, `alpha = 42`. A throwaway driver sent prompts as a client.

- **Models:** `claude-opus-5-5` answered the conversation; rationing was switched on with `claude-haiku-5-5`, which also wrote the summary. 5 Opus requests: 16 tokens sent at the full price, 9,859 read from the cache, 6,090 written, 495 generated. 2 Haiku requests: 3,107 in, 496 out. About 4.3 cents in all, by the script's sum at the day's prices.
- **The endpoint:** not tried; it was out of reach from this machine in Milestone 9's check.
- **Raw results:** [`2026-11-16-compaction-live-check.json`](2026-11-16-compaction-live-check.json): each answer, the rationing's text and counts, the summary and its counts, and what the last request left out.
- **Dry run:** the same driver against a throwaway stand-in that played both the conversation's model and the rationer: every step ran.

## What each step did

1. **"Read big.txt and tell me in one sentence what it holds."** Opus read the file (`read_file` gave 8,315 characters, its numbered lines) and answered: a build settings file whose one real setting is `alpha = 42`, on line 62. The turn ended, and Haiku rationed the result to 108 characters: "Big.txt holds build settings notes, mostly commented-out history lines, with one live setting, `alpha = 42`." It became an edit of the result at once.
2. **"What is the value of alpha in that file?"** Opus answered 42, from the rationed result, but it also noticed that its earlier read "gave back a summary instead of the file's lines", ran `search` to confirm the line, and corrected what it had said of the comment lines' count, which the short text could no longer support.
3. **A summary of the first turn** was asked for: Haiku wrote 455 tokens of notes, the task, the call and what it gave, and it was accepted as written.
4. **"What file did I first ask you to read, and what was alpha?"** Opus answered from the summary: `big.txt`, and 42. The request left out the four items of the summarized turn as `summarized`, and one piece of reasoning written with them in view.

## What it shows

- **Rationing keeps what the task needs and drops the rest.** 8,315 characters became 108, and the one value the next question asked about survived.
- **The model notices that a result was cut.** A rationed result stands where the tool's output stood, and Opus read it as a summary, not as the file. It re-checked with a tool before answering, which cost a round. A rationed result that says so ("rationed from 8,315 characters by …") might spare that; it would also be text the program adds, which the owner's rule of no hidden text weighs against. Not decided.
- **A summary stands in for a turn, and the next answer used it.** The summary went out as the first block of the next prompt's message, and the reasoning written before it was left out, as designed.
- **Haiku is a cheap rationer here:** its two calls cost under half a cent.
- **Nothing reached the log that should not:** no key anywhere.

## Not tried

- Rationing a turn with several long results, and a summary of more than one turn.
- The OpenAI-compatible endpoint as rationer.
- A pin live: it changes nothing sent, and was tried offline.
