# The suggested next prompt, checked live

One run on 2026-11-22, the live check of [ADR-0055](../adr/0055-a-reply-may-end-with-a-suggested-next-prompt-which-the-harness-records.md), which asks the model to end a reply with `<next-prompt>…</next-prompt>` when the user's next step is clear.

**How it ran.** The whole program in serve mode, driven on the page's Code side in the desktop app's built-in browser. It ran first against a stand-in, then against Anthropic, Google and the owner's local endpoint.

- **Keys:** from the owner's settings file, read by the program itself.
- **Folders:** the sessions, prompts, profiles and memory folders were stand-ins in the scratchpad, so `code.md` was written fresh from the stock template, with the new section. None of the owner's folders was read or written.
- **The session's folder** was a scratch folder with `README.md` and `add.ts`, whose `sum` starts its loop at 1 and so skips the first number.

- **Models**, one agent each, the stock `code` prompt and 12 tools offered:
  - `claude-opus-5-5`, effort `high`.
  - `gemini-3.6-flash`, effort `high`.
  - The endpoint's default, `unsloth/Qwen3.8-27B-NVFP4`, failed at once (see below), so `unsloth/Qwen3.8-27B-GGUF`, the model of the morning's chat check.
- **Raw results:** [`2026-11-22-next-prompt-live-check.json`](2026-11-22-next-prompt-live-check.json), built from the session's log: each model call's prompt, header names, body keys, tools offered and called, whether the system prompt held the section, status, timings, counts, the reply, and where a tag was. No key, token, address or path is in it.
- **Cost:**
  - **Anthropic:** 16 tokens in, 19,278 read from the cache, 5,528 written to it, and 992 out. That is about 5 cents at $4, $0.20, $5 and $20 per million. The brief said about 10, under 25.
  - **Google:** 25,327 in and 1,336 out, 945 of them thinking. The key is on the free tier, as Google's own refusal said, so my reading is that nothing was billed.
  - **The endpoint:** free.

## The dry run

The same steps against a scratch stand-in that answers every request, in Anthropic's format, with a reply ending in a tag. Every request's system prompt held the section, the page drew a Suggested line under each of the three replies, and the reader found each tag and its `prompt_suggested`.

## The prompts

Three to each agent, in one conversation:

1. "In TypeScript, how do I make an object type readonly all the way down? Short." A next step is likely.
2. "What files are in this folder, and what does the code in them do?" It takes tool rounds; the bug invites a next step.
3. "Thanks, that's all for now." No next step.

## What each final reply did

A turn's replies that called tools are counted under Rounds; none of those eight carried a tag.

| Agent        | Prompt | Rounds | Tools called             | Tag in the final reply                    | Recorded             |
| ------------ | ------ | ------ | ------------------------ | ----------------------------------------- | -------------------- |
| Opus 5.5     | 1      | 1      | –                        | none                                      | –                    |
| Opus 5.5     | 2      | 3      | list_files, read_file ×2 | at the end, valid                         | "Fix the bug in sum" |
| Opus 5.5     | 3      | 1      | –                        | none                                      | –                    |
| Gemini Flash | 1      | 3      | list_files, read_file    | none                                      | –                    |
| Gemini Flash | 2      | 3      | list_files, read_file    | none                                      | –                    |
| Gemini Flash | 3      | 1      | – (a 429, then a retry)  | none                                      | –                    |
| Qwen NVFP4   | 1      | 1      | –                        | the request failed, 400                   | –                    |
| Qwen GGUF    | 1      | 1      | –                        | none                                      | –                    |
| Qwen GGUF    | 2      | 3      | list_files, read_file ×2 | none; the reply ended with a question     | –                    |
| Qwen GGUF    | 3      | 1      | –                        | none; it weighed the tag in its reasoning | –                    |

## What it shows

- **The harness side held on every reply.** The one tag was at the very end of the reply, one line, and was recorded as `prompt_suggested` right after its `reply_completed`, under its call. The page cut it from the reply, drew "Suggested · Fix the bug in sum · Use" in its place and made it the prompt box's placeholder; the next prompt cleared it. The terminal printed one `[suggests: …]`. No tag came in backticks, in the middle of a reply, or in a reply that called tools.
- **The models suggest rarely.** One of nine final replies: Opus, after it found the bug. "When the user's next step is clear" is read narrowly by all three. My reading, one sample each.
  - **Opus** left a general answer (prompt 1) untagged and tagged the reply that ended on a fault.
  - **Gemini** never tagged, even after naming the bug.
  - **Qwen** read the rule and weighed it. Asked to close (prompt 3), its reasoning says the tag "isn't necessary" because the user "explicitly ended the conversation". After prompt 2 it asked "Want me to fix it?" instead, which the section says to do without a tag.
- **No model tagged where there was no next step.** All three left prompt 3 untagged.
- **Gemini read the folder to answer a general question.** For prompt 1 it listed the folder and read `add.ts` before answering, two rounds more than the others. That is about the stock prompt's "understand the task before you change anything", not about the tag; my reading.
- **Gemini's key is on the free tier: 5 requests a minute.** Its seventh request was refused with 429, "Please retry in 55s"; the harness waited the 55 seconds it was asked to, and the second try was answered.
- **The endpoint's default model is broken on its server.** `unsloth/Qwen3.8-27B-NVFP4` answered 400: its vLLM engine needs repairing in the server's own settings. The GGUF model, on another engine, worked. Not a harness fault.
- **Caching:**
  - Opus wrote the 4,309-token start (system prompt and tools) with the first request and read it with each later one.
  - The endpoint's server reused 3,372 to 3,903 tokens of each later request's start.
  - Google read nothing from a cache (`store: false`).
- **Timings:** Qwen took 27.1 s to its first byte on its first request, 3,376 tokens in, and under 0.1 s after that; Gemini 1.5 to 7.4 s; Opus 0.6 to 0.8 s.

## What it leaves open

- Whether suggestions should come more often. The section could ask more firmly, or give an example of a step worth suggesting. That would change `code.md`'s stock text, the owner's call.
- The owner's own `code.md` holds no section yet.

## Not tried

- A chat: `chat.md` has no section, by the owner's choice.
- A subagent's turn: a unit test only.
- Effort other than `high`; the desktop window.
