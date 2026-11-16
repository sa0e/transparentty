# Milestone 10's cache markers and preview, live

One run on 2026-11-16, Milestone 10's sixth increment ([ADR-0031](../adr/0031-the-harness-places-two-cache-markers-and-counts-in-tokens.md)), in the owner's run to Milestone 11, which pre-approved billed runs under $1 in all once their dry run passed. The real program ran in serve mode inside a scratch project with an `AGENTS.md`, never this repository, the owner's `.env` read by the program alone. A throwaway driver sent prompts as a client and, before each, worked out the desk's cache preview with the page's own code (`applyDeskEvent` and `deskOf` from `gui/src/desk.ts`) over the session's log, then read what the request was counted for.

- **Model:** `claude-opus-5-5`, the cache's lifetime 5 minutes, the program's eight tools and the stock template. 5 requests: 20 tokens sent at the full price, 9,597 read from the cache, 2,726 written, 315 generated; about 2.2 cents at Opus 5.5's prices of the same day.
- **Raw results:** [`2026-11-16-cache-live-check.json`](2026-11-16-cache-live-check.json): each step's preview, the markers its request recorded, and its counts.
- **Dry run:** the same driver against the stand-in, no key: every step ran and no file held a key.

## What each step did

| Step                              | Preview: read | Read  | Preview: written | Written |
| --------------------------------- | ------------- | ----- | ---------------- | ------- |
| Turn 1                            | none yet      | 0     | none yet         | 2,433   |
| Turn 2                            | 2,433         | 2,433 | 8                | 23      |
| Turn 3                            | 2,456         | 2,456 | 8                | 23      |
| After an edit of the first prompt | 2,430         | 2,354 | 63               | 147     |
| A split after the first reply     | 2,431         | 2,354 | 21               | 100     |

## What it shows

- **The program's own requests cache as the probe did.** Every request carried its two markers; from the second on, each turn read everything the turn before wrote and wrote only itself, 23 tokens a turn; 4 tokens a request went at the full price.
- **The preview's read is exact when an earlier entry matches.** Both later turns were predicted to the token: the read is the matching request's own count, not an estimate.
- **After a change the start is estimated, about 3% high.** An edit and a split each read the shared start, 2,354 tokens; the preview, working it out from characters at the last request's ratio, said 2,430 and 2,431.
- **The preview's writes are what is on the desk, not the prompt still to be typed.** It was taken before each prompt was sent, so each actual write holds that prompt and its framing as well: 23 against 8 for a short turn. A change's writes ran about twice the estimate for the same reason, and because a message's framing costs tokens that characters do not show.

## Not tried

- A wait past the lifetime, so the preview would say the start has gone: it would cost time, not money.
- The lifetime of an hour, and the page's picker, live: the probe of increment 1 tried an hour's markers; the picker was tried offline.
- The OpenAI-compatible endpoint, which takes no markers.
