# Relief on the owner's server, checked live

One run on 2026-11-19, A2's sixth increment ([ADR-0044](../adr/0044-when-the-context-nears-the-window-the-harness-summarizes-the-turn-so-far.md)). The owner chose who ran it and on what: "You run it, use unsloth/Qwen3.8-27B-GGUF for a large context". The run was the program itself, from the command line, on the owner's local endpoint alone, with the Anthropic key blanked, the stock prompts in a scratch folder, and a guard of 60 rounds. It cost nothing.

- **Model and window:** `unsloth/Qwen3.8-27B-GGUF`. The owner's server loaded it, at the setup's one short request, with a window of 164,096 tokens. Its list gives `vram_fit_context_length` 164,096 and `native_context_length` 262,144. The ceiling is 139,482, opencode's 15% kept free.
- **The task:** 20 files of 330 lines, each with filler and one key on line 150, written by `scripts/relief-live.ts setup`. The server counted one file at about 8,340 tokens, numbering allowed for, so 17 files pass the ceiling and 3 more follow. The prompt: "The folder holds 20 files, file-01.txt to file-20.txt. Read them one at a time, in order. Each holds one line that gives its key. When you have read them all, tell me every key, by file, and their sum."
- **Raw results:** [`2026-11-19-relief-live-check.json`](2026-11-19-relief-live-check.json), written by `scripts/relief-live.ts summary`: the counts, the relief and its whole summary, the answer, and the checks. The folder's path is masked, and no address, key or provider id is in it.
- **Time:** 295 seconds from the prompt to the answer.

## What happened

| Requests | What they held                                                        |
| -------- | --------------------------------------------------------------------- |
| 1 to 16  | The prompt, then one more file each; 136,556 by the 16th              |
| relief   | About 145,035 reckoned, past the ceiling of 139,482                   |
| 17 to 21 | 13,517 at the first after relief; then one more file each; the answer |

- **The reads:** the model read the files one per round, as asked, and called no other tool. It kept no plan with `update_plan`.
- **Before each request,** the server's list was read again, and gave 164,096 every time.
- **When relief came:** after `file-15.txt`'s result. The harness reckoned 145,035 tokens against the ceiling, wrote `relief.md` from its draft, and asked the model for a summary.
- **The summary:** 1,904 characters. It held the task in the user's words, the keys of files 1 to 15 in a table with their running sum, 83,280, the files still to read, and a caution not to guess the rest from a pattern.
- **After it:** the summary stood in for the first 14 rounds, 42 items left out "summarized" in every request after. `file-15.txt`'s read and result were kept whole. The next request held 13,517 tokens.
- **The answer:** the model read files 16 to 20 and answered with all 20 keys by file and their sum, 116,990, which is right.

## What it shows

- **Relief works on a real model and a real window.** All five hopes held:
  - relief ran, and its summary was put in place;
  - the summary held the key of every file read before it;
  - the turn ended with its own reply, with no refusal;
  - the answer named all 20 keys and the right sum;
  - the server's list was read before every request.
- **The summary kept what the work needed, exactly.** All 15 keys, the running sum, and what was left to do. Its own caution not to guess the rest is the kind of thing the stock `relief.md` asks for when it says to keep every number needed again.
- **The kept round was summarized too, harmlessly.** `relief.md` asks the summarizer to leave the newest calls out. The summary still listed `file-15.txt`'s key, which the kept round also held. The model did not read the kept round as a second look, as the probe's model had; it went on to file 16.
- **Nothing was fitted, and nothing was cut.** Every request asked for 16,000 tokens of output, since the room left was always more. No reply reached its output limit, so `output-limit.md` was never sent.
- **The cache carried the run.** Each request before relief sent 9,523 new tokens and read the rest from the server's cache. The first after relief read none, since its start had changed, and the ones after it read again.

## Not tried

- **Relief more than once in a turn:** a window this large needed one only. A second would need about twice the reading.
- **A small window,** where the output limit is fitted and relief comes every round or two.
- **A turn's first request past the ceiling:** the gap ADR-0044's increment 5 found, left to a step of its own.
- **The page:** the note under the round, the desk and the Usage panel, during this run. The owner's try in the window is still to come.
