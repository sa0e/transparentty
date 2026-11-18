# A change of effort and the cache, probed live

One run on 2026-11-18, the effort setting's third increment ([ADR-0037](../adr/0037-each-agent-works-at-an-effort-level-its-models-list-gives.md)), approved by the owner beforehand to follow a passing dry run: "Once the dry run passes", four requests as planned. `scripts/probe-effort.ts` sent four requests to Anthropic, each built by the program's own wire builder (`bodyOf` in `scripts/probe-effort-plan.ts`): the program's eight tools, the stock template filled and a line of `AGENTS.md` as the system prompt, adaptive thinking summarized, the program's two cache markers for 5 minutes, and `output_config: {effort}`.

- **Model:** `claude-opus-5-5`, API version as the program sends it. 4 requests: 16 tokens sent at the full price, 6,994 read from the cache, 2,512 written, 75 generated; about 1.6 cents at Opus 5.5's prices of the same day (the script's own sum; the program shows no money).
- **Raw results:** [`2026-11-18-effort-probe.json`](2026-11-18-effort-probe.json): each request's counts at the stream's start and at its end, and each expectation with whether it held.
- **Dry run:** the same script against `scripts/stand-in.ts` on loopback with a made-up key: all four sent, the file written, no key, signature or provider id in it.

## What each request did

| Request | Sent                                     | Effort | Read  | Written | As the documentation predicts |
| ------- | ---------------------------------------- | ------ | ----- | ------- | ----------------------------- |
| first   | One prompt                               | high   | 0     | 2,350   | yes                           |
| grown   | The first, its reply and a second prompt | high   | 2,350 | 23      | yes                           |
| changed | The grown, its reply and a third prompt  | low    | 2,373 | 59      | **no**                        |
| other   | Another first prompt                     | low    | 2,271 | 80      | yes                           |

Every request ended with `end_turn` and sent 4 tokens at the full price.

## What it shows

- **The API takes the level beside the program's markers and thinking.** All four requests were answered; nothing was refused.
- **A change of effort lost nothing from the cache here.** The changed request, at `low` after two at `high`, read all 2,373 tokens the grown request had cached (2,350 + 23) and wrote only its new turn, 59 tokens. The documentation, as the claude-api reference quotes it, says a mid-conversation change of the top-level effort invalidates the messages' cache; on this run it did not.
- **The cached start is shared across levels.** The other request, a new conversation at `low`, read the tools and the system prompt written at `high`: 2,271 tokens, two more than on 2026-11-16 (the stock template's date line).
- **So the desk's note overstated.** It would have said "up to about 2,373 tokens" before this change; the change cost 59, the new turn alone, which any request writes. The owner chose to remove it.

## Not tried

- **Replies that carry reasoning.** The replies were 10 to 45 tokens, so they most likely held little or no reasoning (my reading; their blocks were not kept). Whether a change of effort drops or invalidates earlier reasoning blocks, and with them the cache after them, was not tried.
- Other pairs of levels than `high` and `low`, and a change back.
- The local server, which takes no level.
