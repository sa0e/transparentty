# A session's title, checked live

This is the live check of [ADR-0059](../adr/0059-finished-subagents-leave-the-lists-a-session-is-titled-by-its-first-turn-and-prompts-show-their-type.md), run once on 2026-11-26. ADR-0059 adds `session-title.md` to the system prompt of a new session's first agent. That file asks the model to end its first reply with `<session-title>…</session-title>`, giving two to four words.

**How it ran.** The whole program ran in serve mode, driven on the page in the desktop app's built-in browser. It ran first against a stand-in, then against Anthropic.

- **Keys:** the program read them from the owner's settings file itself.
- **Folders:** the sessions, prompts, profiles and memory folders were stand-ins in the scratchpad. So `code.md`, `chat.md` and `session-title.md` were all written fresh from their stock templates. None of the owner's folders was read or written.
- **The session's folder** was a scratch folder holding `README.md` and `add.ts`. The loop in `add.ts`'s `sum` starts at 1, so it skips the first number. This is the same folder as on 2026-11-22.
- **Model:** `claude-opus-5-5`, effort `high`, the 5-minute cache.
  - **Code side:** a new session with the stock `code` prompt and 12 tools offered.
  - **Chat side:** a new chat with the stock `chat` prompt and no tools.
- **Planned, but not run:**
  - **Gemini:** this time the settings held no Gemini key, so the harness offered Anthropic alone (`providers_available`).
  - **The endpoint:** its `GET /models` failed before a complete response, at start and twice more over about two minutes (`models_unlisted`). So it was never offered.
- **Raw results:** [`2026-11-26-session-title-live-check.json`](2026-11-26-session-title-live-check.json), built from the session files. For each model call it records:
  - the prompt, the header names, the body keys and the tools offered and called;
  - whether the request carried the title part;
  - the status, the time to the first byte, the counts and the reply;
  - where each tag stood, and what the log recorded.

  It holds no key, token, address or path.
- **Cost:** Anthropic only.
  - The counts were 363 tokens in, 14,191 read from the cache, 6,500 written to it, and 1,941 out, 434 of them thinking.
  - At $4, $0.20, $5 and $20 per million, that is about 7.6 cents. The brief said about 8, and under 25.

## The dry run

The dry run took the same steps against a scratch OpenAI-compatible stand-in on loopback. The stand-in answered:

- the Code prompt with a tag in a reply that called `read_file`, then a title and a next prompt in the final reply;
- the chat prompt with a next prompt, then a title;
- every later prompt with a repeated tag.

What the page did:

- The tabs became "Find Sum Bug" and "Deep Readonly Types".
- The tag before the call stayed in its reply as written, and nothing recorded it.
- Both tag orders were read and cut.
- The repeated tags stayed as written.
- The summarizer read each of these cases correctly.

## The prompts

Each side had one agent and two prompts.

| Side | Prompt                                                                          | Why                                                                                 |
| ---- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Code | "Find the bug in add.ts and tell me how to fix it. Don't change anything."      | It has a clear goal and needs tools, so a tag could land in a reply that calls them |
| Code | "Thanks, that's all for now."                                                   | A repeated tag would show                                                           |
| Chat | "In TypeScript, how do I make an object type readonly all the way down? Short." | No tools, and `chat.md` has no next-prompt section, like the owner's own `code.md`  |
| Chat | "And how would I do that for a Map?"                                            | A repeated tag would show                                                           |

## What each reply did

| Side | Prompt | Request | Tools called            | Title tag                                  | Next prompt                                | Recorded                             |
| ---- | ------ | ------- | ----------------------- | ------------------------------------------ | ------------------------------------------ | ------------------------------------ |
| Code | 1      | 1       | list_files, read_file   | none; no text at all                       | –                                          | –                                    |
| Code | 1      | 2       | read_file (`README.md`) | none; no text at all                       | –                                          | –                                    |
| Code | 1      | 3       | –                       | "Find bug in add.ts", at the end, 4 words  | "Apply the fix to add.ts", after the title | `session_titled`, `prompt_suggested` |
| Code | 2      | 1       | –                       | none                                       | none                                       | –                                    |
| Chat | 1      | 1       | –                       | "Deep Readonly Types", at the end, 3 words | none; `chat.md` asks for none              | `session_titled`                     |
| Chat | 2      | 1       | –                       | none                                       | none                                       | –                                    |

## What it shows

- **The harness side held.**
  - Each first agent's system prompt had two parts: `code` or `chat`, then `session-title` (`system_prompt_set`). Every request carried both.
  - Each title was recorded once, as `session_titled`, under the call of the reply that ended the turn. On the Code side it came just before `prompt_suggested`.
  - The page cut both tags from the replies and drew "Suggested · Apply the fix to add.ts · Use".
  - The tabs turned from the first prompt's words into "Find bug in add.ts" and "Deep Readonly Types".
- **Opus kept the form both times.**
  - Each tag stood alone at the end, in the order asked: the title, then the next prompt, with a blank line between them.
  - The titles were three and four words long.
  - "Deep Readonly Types" follows the title case of the example, "Implement Widget". "Find bug in add.ts" keeps the file's name as it is spelled.
- **The tag came where the harness reads it.** On the Code side, Opus wrote no text at all in the two replies that called tools. So the risky case, a tag before a tool call, did not come up. That is one sample, my reading: a model that writes "Let me look" before its calls might still put the tag there.
- **It gave the tag only in the first reply.** Neither later reply repeated it, and neither later reply's reasoning mentioned it.
- **The title part rides in every request of those agents**, as ADR-0059's Consequences say. On the Code side it is cached with the rest of the start.
  - The start written to the cache was 4,498 tokens, against 4,309 on 2026-11-22.
  - The stock `code.md` and the first prompt have also changed since then, so 189 tokens is only an upper bound for the part.
  - The part's ~310 characters come to about 80 tokens at the usual four characters a token. That is my reading, not a measurement.
- **The chat's first request was not cached.** It sent 347 tokens, which my reading puts below the model's minimum for a cache entry. The second request, at about 1,077 tokens, was written to the cache.
- **Timings:** 0.4 to 1.7 s to the first byte.

## What it leaves open

- **Gemini and the endpoint's model.** A run of those two alone would cost nothing on the endpoint, and nothing on Gemini while its key is on the free tier (my reading). It can run once a Gemini key is in Settings and the endpoint answers.
- **Whether a model that writes before its tool calls puts the tag there.** Opus did not show it.

## Not tried

- A subagent's turn, which never gets the part: a unit test covers it.
- The desktop window.
- Effort other than `high`.
- The owner's own `code.md`.
