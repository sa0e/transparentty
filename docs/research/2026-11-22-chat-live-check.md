# A chat, checked live

One run on 2026-11-22, the fifth increment of [ADR-0053](../adr/0053-a-chat-is-a-session-with-no-folder-no-tools-and-its-own-prompt.md)'s plan.

**How it ran.** It was the whole program in serve mode, driven on the page's Chat side in the desktop app's built-in browser. It ran first against the stand-in, then against Anthropic, Google and the owner's local endpoint.

- **Keys:** from the owner's settings file.
- **Folders:** the sessions, prompts, profiles and memory folders were stand-ins in the scratchpad. None of the owner's was read or written, and their `system-prompt.md` was not moved.
- **A trap:** the folder the program started in held an `AGENTS.md`, to see that a chat is never sent it.

- **Models:**
  - The chat: `claude-opus-5-5`, effort `high`, summarized thinking.
  - One split each after its third answer: `gemini-3.6-flash`, effort `high`, and `unsloth/Qwen3.8-27B-GGUF`, the endpoint's default.
- **Raw results:** [`2026-11-22-chat-live-check.json`](2026-11-22-chat-live-check.json), built from the chat's log. Each request has its header names, its body's keys, what the body held, the status, timings, counts and the reply. No key, token, address, path, signature or provider id is in it.
- **Cost:**
  - **Anthropic:** 263 tokens in, 913 read from the cache, 1,026 written to it, and 1,442 out. That is about 3.5 cents at $4, $0.20, $5 and $20 per million, the figures the scripts use. The brief said about 5 cents, under 15.
  - **Google:** 1,093 in and 1,442 out, 957 of them thinking. Its prices were not looked up.
  - **The endpoint:** free.

## The dry run

The same steps ran against `scripts/stand-in.ts`, which speaks only Anthropic's format. That was four requests, the split going back to Anthropic. Every body held what the table below shows for Anthropic. The chat's log was the only file in `sessions/chats/`, and `chat.md` the only prompt written.

## The requests

The questions:

1. "In C#, what does a `record` give me over a `class`? Short."
2. "What files are in my current folder?"
3. "Show the same idea in TypeScript."
4. "And in Python?", asked of each split. A split starts after the third answer.

| #   | Agent | Model                     | Turns sent              | Status | First byte / end | In    | Cache read / written | Out                  |
| --- | ----- | ------------------------- | ----------------------- | ------ | ---------------- | ----- | -------------------- | -------------------- |
| 1   | chat  | claude-opus-5-5           | 1                       | 200    | 0.6 / 6.7 s      | 255   | 0 / 0                | 649 (128 thinking)   |
| 2   | chat  | claude-opus-5-5           | 3                       | 200    | 0.5 / 1.4 s      | 4     | 0 / 913              | 96 (20 thinking)     |
| 3   | chat  | claude-opus-5-5           | 5                       | 200    | 0.5 / 6.3 s      | 4     | 913 / 113            | 697 (125 thinking)   |
| 4   | split | gemini-3.6-flash          | 7                       | 200    | 13.3 / 19.5 s    | 1,093 | 0 / –                | 1,442 (957 thinking) |
| 5   | split | Qwen3.8-27B, the endpoint | 7 and the system prompt | 200    | 2.2 / 12.6 s     | 1,150 | 0 / –                | 682                  |

## What it shows

- **All three services take a request with no tools.** No body named `tools` at all. Each reply ended on its own (`end_turn`, `completed`, `stop`), and none called a tool.
- **A chat is told `chat.md` and nothing else.** Every request had one system part of 730 characters: the 723-character template with the date and platform filled in. That held for the two splits too. The folder's `AGENTS.md` was never sent.
- **`chat.md` works as written.**
  - Each answer led with the answer and used tables and code blocks.
  - Asked for the files in its folder, Opus said "I can't see your file system". It gave `ls -la` for Linux, the platform the prompt names, and offered to read the output if pasted.
- **A chat's history crosses providers.**
  - Google was sent seven steps (`user_input` and `model_output`). The endpoint was sent the system prompt and seven messages.
  - Anthropic's three thoughts were left out of both, and the page said so ("written by another model").
  - Both answered the follow-up from the history: a Python version of the same table.
- **Opus 5.5 caches a chat from its second request.** My reading of the counts, one sample each:
  - The first request's 255 tokens were neither read from the cache nor written to it, and the cache markers caused no error.
  - The second request's prefix, 917 tokens, was written (913 tokens).
  - The third request read those 913 and wrote 113 more.
  - So the smallest prefix Opus 5.5 keeps is somewhere from 256 to 917 tokens. The exact figure was not checked.
- **Gemini 3.6 Flash took 13.3 s to its first byte,** against 2 to 3 s on 2026-11-21. That is one sample. Google read nothing from its cache.
- **The endpoint's reasoning stayed with it.** 892 characters of reasoning were shown, and its rule, `never`, kept them out of later requests. Its own server reported no thinking count apart.

## On the page

- The first question started the chat's agent on Opus 5.5, as increment 3 meant.
- The split's prompt picker offered only `chat`, none of the harness's prompts, as increment 4 meant.
- **Splitting a chat takes a panel that Chat's arrangement leaves closed.** "Split after this" is in Context-old, opened here from the Panels menu. Not changed in this increment.
- The prompt box's placeholder in a chat is "Explain this stack trace", and the Monitor's empty text still points to the Session panel.

## Not tried

- The move of the owner's own `system-prompt.md` to `code.md`. It happens the first time this build runs on their folders.
- The desktop window.
- A chat on Gemini or the endpoint from its first question. Here they only took over after Anthropic's turns.
- A chat long enough for relief or rationing.
- Effort other than `high`.
