# Gemini through the program, checked live

One run on 2026-11-21, the fifth increment of [ADR-0051](../adr/0051-gemini-is-a-third-provider-reached-through-the-interactions-api-with-nothing-stored.md)'s plan. It was the whole program in serve mode, driven in the desktop app's built-in browser, first against a stand-in for Google on loopback, then against Google with the owner's key. Every folder was a stand-in in the scratchpad: none of the owner's was read or written.

- **Models:** `gemini-3.6-flash` for most of it; `gemini-3.8-flash`, the default, once it answered. Effort `high` throughout, which the picker starts on.
- **Raw results:** [`2026-11-21-gemini-live-check.json`](2026-11-21-gemini-live-check.json), built from the session's log: each request's steps, status, timings, records and counts. No key, token, path or Google id is in it.
- **Cost:** 11 requests, 3 of them refused. The 8 answered came to 28,687 tokens in and 5,222 out, thinking included. Which tier the key is on was not checked.

## Against the stand-in

The stand-in answered the list of models and three scripted replies: a thought with a summary and a call of `clock`; a thought and text; then text, for a second turn. Every body it was sent held what the adapter means to send:

- `store: false` on every request, and no earlier interaction named;
- the thought sent back with its signature and its summary;
- the call with its id and its input as an object, and the result naming the call's tool and id;
- the second turn's request holding the whole conversation;
- the key in `x-goog-api-key` alone, never in the address.

The window showed the summary as reasoning, the `clock` card, and "500 in · 80 out (50 thinking)": 900 in less 400 cached, 30 out plus 50 thinking.

## Against Google

| #   | Model            | Steps sent | Status | First byte / first event / end | Keep-alives | In, cached | Out + thought | Summary pieces |
| --- | ---------------- | ---------- | ------ | ------------------------------ | ----------- | ---------- | ------------- | -------------- |
| 1–3 | gemini-3.8-flash | 1          | 503    | 1.4 / – / 1.4 s, then 3.7, 3.5 | –           | –          | –             | –              |
| 4   | gemini-3.6-flash | 1          | 200    | 2.8 / 2.8 / 2.8 s              | 0           | 2,799, 0   | 17 + 78       | 0              |
| 5   | gemini-3.6-flash | 4          | 200    | 2.8 / 2.8 / 2.9 s              | 0           | 2,947, 0   | 29 + 48       | 0              |
| 6   | gemini-3.6-flash | 7          | 200    | 2.0 / 2.0 / 2.1 s              | 0           | 3,030, 0   | 16 + 31       | 0              |
| 7   | gemini-3.6-flash | 10         | 200    | 1.9 / 1.9 / 1.9 s              | 0           | 3,129, 0   | 29 + 47       | 0              |
| 8   | gemini-3.6-flash | 13         | 200    | 2.5 / 2.5 / 19.2 s             | 0           | 3,251, 0   | 1,084 + 3,410 | 6              |
| 9   | gemini-3.8-flash | 2          | 200    | 15.1 / 66.6 / 66.6 s           | 4           | 2,815, 0   | 17 + 72       | 0              |
| 10  | gemini-3.8-flash | 5          | 200    | 15.1 / 56.1 / 56.1 s           | 3           | 2,957, 817 | 38 + 73       | 0              |
| 11  | gemini-3.6-flash | 16         | 200    | 2.7 / 2.7 / 2.8 s              | 0           | 7,759, 0   | 25 + 208      | 0              |

The prompts, in the window: "What time is it in Oslo? Use the clock tool." (1–5, and 9–10 on 3.8 Flash); "And in Tokyo?" (6–7); a harder one, every pair of positive integers with x² − y² = 2025 and why the list is complete (8); "Which of those pairs has the smallest x? One line." (11). Every answer was right.

## What it shows

- **Gemini works through the program, end to end.** A tool round, a second turn and a third, on both models. Google took all 12 of the harness's tools as they are, and every thought sent back. `system_instruction` as one string, and a thought's summary sent back, both unverified after increment 1, were taken.
- **Google can be too busy, and the harness handles it.**
  - 3.8 Flash refused three times with 503, `{"error": {"message": "…currently experiencing high demand…", "code": "service_unavailable"}}`, and `retry-after: 30`.
  - The harness waited 30 s each time, "as the provider asked", then failed the turn after its third try, and the window said so in Google's words.
  - A few minutes later the same model answered.
- **The keep-alives carried 3.8 Flash past the silence limit.** Its first events came 66.6 and 56.1 s after sending, past the 60-second limit, with a keep-alive every 15 s before them. ADR-0051's decision 9 meant exactly this, and it held. 3.6 Flash answered in 2 to 3 s and needed none.
- **Summaries come when a thought is long.** The 3,410-token thought came with a summary of 2,205 characters in six `thought_summary` deltas, each `{type, content: {type: "text", text}}`, as the stream reads them. Thoughts of 31 to 78 tokens came with none, as in the probe. The window shows "Reasoning · none shown" for those.
- **Google's own cache works on 3.8 Flash.** Request 10 read 817 tokens from it, and the window showed "2140 in", the total less the cache. 3.6 Flash read none, up to 7,759 tokens.
- **A thought sent back seems to be paid for again, in full.** My reading of the counts, not stated by Google: each request's input is the last one's, plus the reply's output and its thought tokens, plus the new prompt.
  - 2,799 + 17 + 78 + the result ≈ 2,947.
  - After the 3,410-token thought, the input grew from 3,251 to 7,759: its 1,084 of text, about 3,400 for the thought, and the short prompt.
  - Under the `always` rule every earlier thought goes back with every request, so a long thought costs its size again on every later one. Its signature was 11,888 characters.
- **Two `user_input` steps in a row are taken.** A failed turn's prompt went back before the next one, and Google answered the second.
- **Google listed 10 of the table's 11 models.** `gemini-3-pro-preview` was missing, so it was not offered.
- **The key was never seen.** Its text appears nowhere in the session's log, and the window shows `x-goog-api-key: [redacted]`.

## Not tried

- **Several texts in one `user_input`,** as a summary before a prompt would make.
- **A thought refused after the history changed:** decision 5 still rests on the probe's one sample.
- **A request too long for the window,** whose refusal is still an ordinary error.
- **Effort other than `high`,** and the Gemini 4 models.
- **Whether earlier turns' thoughts need to go back at all.** Google's docs ask for them in a stateless conversation; whether leaving out those of finished turns is refused, or costs the model anything, was not tried.
