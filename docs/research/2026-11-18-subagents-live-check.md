# Subagents, checked live: a boss on Anthropic, its subagents on the local endpoint

Two runs on 2026-11-18, O1's fourth increment ([ADR-0039](../adr/0039-a-boss-starts-a-subagent-with-a-tool-call-and-reads-its-last-reply.md)), approved by the owner beforehand: "After a free rehearsal", the billed run to follow with no stop if the rehearsal got subagents started and their answers back to the boss. The owner said their local server was up.

The run is the program itself, in the terminal, with the owner's `.env`, in a scratch folder written by `scripts/subagents-live.ts setup`: three files whose first lines are 417, 92 and 1388, a profile `local` that names the `openai-compatible` provider and its configured model, and scratch folders for prompts, sessions and memories. Each prompt was capped at 6 rounds (`TRANSPARENTTY_MAX_ROUNDS=6`). The boss was told:

> Using delegate with the profile local, have one subagent read notes-a.txt and notes-b.txt and another read notes-c.txt, each reporting the number on its files' first line. Then ask the first subagent, with message_subagent, which of its two numbers is larger. Finally tell me the three numbers and that answer.

- **Rehearsal:** the same, with `ANTHROPIC_API_KEY` blank, so the local endpoint was the boss too. Free.
- **Billed run:** Anthropic's `claude-opus-5-5` as the boss, as the program sends it (effort `high`, its cache markers, `max_tokens` 16,000); the local endpoint's `unsloth/Qwen3.6-35B-A3B-MTP-GGUF` for the subagents. 3 boss requests: 8 tokens sent at the full price, 7,304 read from the cache, 4,026 written, 469 generated; **about 3.1 cents** at Opus 5.5's prices of the same day (the script's own sum; the program shows no money), against the brief's estimate of about 10.
- **Summaries:** [`2026-11-18-subagents-live-check.json`](2026-11-18-subagents-live-check.json): for each run, each agent's provider, model, boss, prompts, requests, tokens, calls and last reply, and the checks. Written by `scripts/subagents-live.ts summary` from the session logs, which stay in the scratchpad since they hold the server's address; no key, address, signature or provider id is in it, and the scratch paths are masked.

## What each run did

| Agent                                    | Rehearsal (all local)                                                                                                             | Billed run                                                                                                                                                        |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The boss                                 | 3 requests, 19.6 s from first to last: `delegate` twice, naming `local`; `message_subagent` once; a final answer                  | 3 requests, 8.1 s: the same three calls and a final answer                                                                                                        |
| The first subagent (notes-a and notes-b) | 3 requests: two `read_file` calls in one reply, its report, then its answer to the boss's second prompt, "417 is larger than 92." | 3 requests: two `read_file` calls of the first line only (`offset` 1, `limit` 1), its report, then "417 (from notes-a.txt) is larger than 92 (from notes-b.txt)." |
| The second subagent (notes-c)            | 2 requests: `read_file`, then "The number on the first line of `notes-c.txt` is **1388**."                                        | 2 requests, the same                                                                                                                                              |

The billed boss's final answer: "The subagents reported these first-line numbers: notes-a.txt: 417, notes-b.txt: 92, notes-c.txt: 1388. When I asked the first subagent which of its two numbers is larger, it said 417 (from notes-a.txt) is larger than 92 (from notes-b.txt)."

## The checks

All seven held on both runs:

1. The boss called `delegate` twice, naming the profile `local`.
2. It spoke to a subagent again with `message_subagent`, and had its reply.
3. Both subagents ran on the local endpoint.
4. Each subagent read a file with `read_file`.
5. The two subagents worked at the same time: each asked for its file before the other reported.
6. The subagent spoken to again answered 417, with its first exchange in view.
7. The boss's answer holds 417, 92 and 1388.

The first check first came out as differing on the rehearsal, because the summary cut each call's input at 160 characters before looking for the profile, and the local boss's tasks began with the scratch folder's whole path. The summary now reads the profile from the whole input; the log itself showed both calls naming it.

## What it shows

- **The design works with a real boss and a real local model.** A billed boss handed reading to an unbilled model, each subagent used the file tools, and the boss read their reports and spoke to one again, all in the program's own loop, with every request and call on the record.
- **The local server answered two subagents at once,** as the 2026-11-13 probe saw for two plain requests.
- **A subagent spoken to again answered from its history,** without being told its first numbers again by the billed boss; the local boss did repeat them in its message.
- **It was quick and cheap.** The local model reasoned briefly here (33 to 130 tokens a reply); the billed boss wrote 469 tokens over three requests, 17 of them reasoning, and the second and third read its start from the cache.
- **The two bosses wrote their tasks differently.** The local boss put the folder's absolute path in each task; Anthropic's said "in the project folder". Both worked, since a subagent works in the same folder.

## Not tried

- A subagent that changes a file, so an ask comes to the user from a subagent, and two subagents that change the same file.
- A boss that starts more than four subagents, so one waits for a place.
- A subagent the user stops directly, and a boss stopped while its subagents work.
- The page: the owner's own look, with a real boss that delegates.
- A longer task, where the local model's reasoning and the silence limit (300 s) would matter.
