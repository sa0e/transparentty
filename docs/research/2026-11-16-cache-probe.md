# Caching with the harness's two markers, probed live

One run on 2026-11-16, Milestone 10's first increment ([ADR-0031](../adr/0031-the-harness-places-two-cache-markers-and-counts-in-tokens.md), decision 9), in the owner's run to Milestone 11, which pre-approved billed runs under $1 in all once their dry run passed. `scripts/probe-cache.ts` sent seven requests to Anthropic, each built by the program's own wire builder, offering the program's eight tools (an ordinary conversation's), with the stock template filled and a line of `AGENTS.md` as the system prompt, adaptive thinking summarized, and the two markers the harness will place (`withMarkers` in `scripts/probe-cache-plan.ts`): one on the system prompt's last block, one on the last message's last block.

- **Model:** `claude-opus-5-5`. 7 requests: 28 tokens sent at the full price, 11,593 read from the cache, 2,554 written for 5 minutes and 2,359 for an hour, 157 generated; about 3.7 cents at Opus 5.5's prices of the same day (the script's own sum; the program shows no money).
- **Raw results:** [`2026-11-16-cache-probe.json`](2026-11-16-cache-probe.json): each probe's counts at the stream's start and at its end, and each expectation with whether it held.
- **Dry run:** the same script against a throwaway stand-in, no key: all seven sent, the file written.

## What each probe did

| Probe      | Sent                                                   | Read  | Written       | As expected |
| ---------- | ------------------------------------------------------ | ----- | ------------- | ----------- |
| first      | One prompt                                             | 0     | 2,348 (5 min) | yes         |
| again      | The same request                                       | 2,348 | 0             | yes         |
| grown      | The first, its reply and a second prompt               | 2,348 | 23            | yes         |
| split      | Another first prompt                                   | 2,269 | 80            | yes         |
| edited     | The grown conversation with its first prompt edited    | 2,269 | 103           | yes         |
| hour       | A system prompt with one line more, markers of an hour | 0     | 2,359 (1 h)   | yes         |
| hour again | The same request                                       | 2,359 | 0             | yes         |

Every request sent 4 tokens at the full price: what follows the last marker, which here is only the request's own framing.

## What it shows

- **The two markers do what the design needs.** A repeated request reads everything; a conversation one turn on reads everything the turn before wrote, through the provider's look back from the new last block to the old one, and writes only the new turn (23 tokens).
- **The marker after the system prompt is the shared start.** A split, a different first prompt, read 2,269 tokens: the eight tools and the system prompt, which every conversation and split with the same start shares. On these requests the start is about 97% of everything sent.
- **A change costs from the last marker before it, not from the item.** Editing the first prompt left the same 2,269 read as the split and wrote everything after the system prompt, as the brief's drawing said. Here no marker stood between the system prompt and the edited prompt, so nothing more could be read.
- **An hour is asked for and kept.** The hour's markers wrote 2,359 tokens for an hour, and the same request read them back.
- **Writes by lifetime arrive only at the stream's start.** `message_start` carried `cache_creation` with `ephemeral_5m_input_tokens` and `ephemeral_1h_input_tokens`; `message_delta` repeated the totals (`cache_creation_input_tokens`, `cache_read_input_tokens`, `input_tokens`) without the split. The documentation does not say this. The adapter has to take the split from the start.
- **The documentation's counting holds:** `input_tokens` counts only what is neither read nor written.

## Not tried

- A request below the 512-token minimum: every request here was over 2,300.
- A wait past five minutes, to see an entry expire: it would have cost the run nothing but time.
- Thinking settings changed between requests, which the documentation says invalidates the cache: the program does not change them within a conversation.
- More than two markers, the provider's automatic marker, and the OpenAI-compatible endpoint.
