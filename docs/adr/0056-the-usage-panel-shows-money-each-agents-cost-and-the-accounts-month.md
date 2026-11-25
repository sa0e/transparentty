# ADR-0056: The Usage panel shows money: each agent's cost at a dated price table, and the account's month from Anthropic

**Status:** Accepted
**Date:** 2026-11-24
**Deciders:** Project owner

## Context

On 2026-11-24 the owner asked to redo the Usage panel ([ADR-0036](0036-the-usage-panel-sums-the-log-per-agent-against-the-models-listed-limit.md)) from scratch: "everything in it's current form is captured in Monitor and Context. The Usage should reflect the billing information available from the API", naming "how much credit $ I have remaining, when it resets, how much money an agent has used".

What the code held:

- **The panel counts tokens only.** For each agent: its context against its model's limit, its requests, its tokens in and out, the cache, and what rationing and summaries did. The Monitor ([ADR-0048](0048-the-monitor-panel-shows-every-agent-live.md)) and the Context panel ([ADR-0053](0053-the-context-panel-shows-each-parts-text-opened-from-the-monitors-chart.md)) now show the same, live.
- **No money anywhere**, by [ADR-0031](0031-the-harness-places-two-cache-markers-and-counts-in-tokens.md)'s decision 3 and ADR-0036's decision 9. That brief had weighed "a dated price table" (prices go stale) against "prices the user enters" (no money until entered).
- **Every call's counts are in the log:** `reply_completed.usage` gives input sent at the full price, read from the cache, written to it (of which kept for an hour), output, and thinking. Both Anthropic's and Gemini's adapters count thinking inside output, and give it again on its own. `src/core/totals.ts` sums them per conversation and per kind of call (`CallKind`).
- **Every response's headers are in the log, whole,** in `wire_response_started.headers` ([ADR-0042](0042-the-harness-sets-every-request-header-so-the-log-shows-them-all.md)).
- **Anthropic is reached through the SDK alone** ([ADR-0041](0041-anthropic-is-reached-through-the-official-sdk-alone.md)), imported only by `src/providers/anthropic/provider.ts`. It sends through `observedFetch`, so the log shows every request.

What Anthropic's API gives, read on 2026-11-24 from its documentation (rate limits, the Admin API, and usage and cost analytics) and from the installed SDK, 1.5.0:

- **The prepaid credit balance:** nothing. Only the Console's Billing page shows it.
- **The month's spend:** `GET /v1/organizations/analytics/cost` (beta `analytics-usage-cost-2026-08-24`; `client.beta.organization.analytics.cost.list` in the SDK). It needs an Admin key (`sk-ant-admin…`), which only an organization has, not an individual Console account. The data lands within 4 hours and can take 24; `data_refreshed_at` says where complete data ends. `amount` is in cents, a decimal string, after discounts and before credits. It can be grouped by model, by cost type and by token type.
- **When it resets:** the tier's monthly spend cap ends its month at 00:00 UTC on the 1st. A request over the cap is refused with 429, `error.details.error_code: "enforced_spend_limit_reached"` and no `retry-after`. A limit the user sets below the cap answers 400. Neither limit's amount can be read, except through spend limits, an early-access preview.
- **Rate limits:** every response carries `anthropic-ratelimit-requests-*`, `-tokens-*`, `-input-tokens-*` and `-output-tokens-*`, each with `-limit`, `-remaining` and `-reset` (RFC 3339). They are replenished all the time, not at fixed moments, and are counted per model class.
- **A request's price:** nothing. The Models API gives a model's limits and capabilities, not its price.

For the other providers: as far as I know, a Gemini API key gives no billing data, which lives in Google Cloud Billing; this was not checked. The OpenAI-compatible endpoint is the owner's own server.

The brief showed a mockup: an Anthropic account block of four cards on top, the session's spend below it as three cards and a row for each agent.

## Decision

The owner's, from the brief:

1. **The harness keeps an Admin key in Settings and asks Anthropic for the month's spend** (the recommended option; against harness sums only, and against both).
2. **No credit balance:** the panel links to the Console's Billing page instead (against my recommendation of a balance the user enters, counted down).
3. **Each agent's cost comes from a dated price table per provider** (recommended; against a table with the user's overrides, and against prices the user enters).
4. **The account block sits on top of the Usage panel, and the session's spend below it,** as the mockup drew them (recommended; against a sheet of its own on the rail).
5. **A narrow panel must still read well,** and the wide layout is the mockup's, unchanged (the owner's addition after the plan). The narrow layouts below only take over when the panel is made narrower.

This supersedes ADR-0031's decision 3 and ADR-0036's decisions 3 and 9, and replaces ADR-0036's panel.

Mine, shown in the plan:

6. **The panel, top to bottom.**
   - **Anthropic account:** the month's spend, Anthropic's figure before credits, "complete to" its `data_refreshed_at`, each model on hover; "Spend cap resets" with the 1st of next month at 00:00 UTC; the newest rate-limit headers for each model, how much is left and when it is full again; a link to the Console's Billing page, opened through `open_link` ([ADR-0045](0045-a-reply-is-drawn-as-markdown-by-elements-of-ours-and-never-becomes-markup.md)); and Refresh. With no Admin key, the block says how to add one. After a spend-cap refusal it says "Paused until" the 1st.
   - **One line for the others:** "Gemini: no account data through the API key · Local endpoint: free".
   - **This session:** three cards, what it spent, what the cache saved, and what the harness's own work cost (rationing, summary and relief calls). Then a row for each agent, a subagent under its boss in the Session panel's order: its model, its cost, a bar of where the money went (input, cache write, cache read, output with thinking), its last call's cost, and the session's sum last.
   - **Every figure computed here says it is an estimate,** at list prices of the table's date. A model the table does not price reads "no price"; a call with no counts, "not counted".
7. **The narrow layouts.** The panel reacts to its own width by a container query, as `.form-grid` already does, since a docked panel narrows while the window does not.
   - The cards sit in a grid that fits as many as there is room for.
   - Below about 520px (360px as first decided; see increment 4), an agent's row takes two lines: its name and cost, then its model, the bar and "last $0.04". The table's head goes.
   - Below about 260px, the bar and the last call go.
   - A long name ends in an ellipsis. Numbers never wrap. The session's sum stays the last line.
   - What leaves the line is in the row's hover text.
8. **Prices travel in the log.** At start, beside `providers_available`, the harness records `prices_known` for each provider: the table's date, where it was read, and for each model its prices per million tokens for input, output, a cache read, a cache write kept 5 minutes and one kept an hour, with a long-prompt tier where the provider has one (Claude Haiku 5.5 above 100K tokens; Gemini's Pro models). A session read later is priced as it was then. The endpoint's table is empty and its agents read "free". _Changed in increment 2 (2026-11-24): no event of its own. Each provider's entry in `providers_available` carries its table as `prices`, since that event is appended from five places and a second one beside it could drift from it; the record and its moments are the same._
9. **Cost is worked out in core,** in `src/core/cost.ts`, pure: a call's counts times its model's prices. Output is priced once, thinking inside it. What the cache saved is what its reads would have cost at the full price, less what they cost and less what writing them cost above the full price. `src/core/totals.ts` keeps a cost beside each token sum, per conversation and per kind of call.
10. **Reading the account is a port in core,** `AccountReader`, implemented in `src/providers/anthropic/account.ts` through the SDK, sending through `observedFetch` like the provider. Its events: `account_read_asked {provider}`, the wire events under it, then `account_read {month, spent, byModel, refreshedAt}` or `account_not_read {error}`. The panel is a fold of them.
11. **It reads when a session opens and when Refresh is pressed;** no timer, since the data is hours behind.
12. **The Admin key is a setting of its own,** `ANTHROPIC_ADMIN_KEY`, in Settings' Anthropic group and handled as the other keys are ([ADR-0049](0049-settings-are-a-file-of-ours-set-from-the-page-with-the-environment-over-them.md)): shown only as set with its last four characters, never sent to the page or written to the log, withheld from a command's environment and masked in tool results, like the program's other keys. It is used for nothing but reading the cost.
13. **The rate limits are a fold of the headers already logged,** each response's named by its model call's model; nothing new is sent for them. A spend-cap refusal is read from the error's body.
14. **ADR-0041's rule widens:** the SDK may be imported by files under `src/providers/anthropic/`, not only `provider.ts`. `CLAUDE.md` says so from the increment that adds the second file. _Not needed, 2026-11-24, increment 6b: the account's reader asks `provider.ts` for its client, `clientOf`, so the SDK is still imported by one file and its client made in one place. ADR-0041's rule and `CLAUDE.md` stand as they were._

The increments, each with its own brief:

1. **The probe**, read-only and not billed, once the owner has made an Admin key: the month's cost whole, by model, and by cost and token type; whether the account is an organization; and the rate-limit headers of a recorded response. Its note in `docs/research/`, and a recording with the amounts replaced in `test/fixtures/anthropic/`.
2. **Prices in core:** the type, the prices in `providers_available`, Anthropic's and Gemini's tables read from their pricing pages that day, the endpoint's empty one, and `costOf`.
3. **Cost in the totals,** per conversation, per kind of call and per kind of token, with the cache's saving; the terminal's line for a conversation adds the estimate.
4. **The page, the session half,** the narrow layouts with it; the old columns go, and what the Monitor still uses stays.
5. **Rate limits from the log,** and the spend-cap refusal, with their card.
6. **The account read in the harness:** 6a, the setting, its place in Settings and the command's environment; 6b, the port, the SDK adapter and the events; 6c, the `read_account` command, and the read when a session opens or the key is saved.
7. **The page, the account half:** 7a, the month's card, Refresh, and the states with no key, an error, and no data landed yet; 7b, the reset, the Billing link, and the line for the other providers.
8. **A live check in the desktop window,** approved first: one short turn on Opus 5.5.

_Increment 1, 2026-11-24, the probe ([the note](../research/2026-11-24-account-probe.md)), three runs, none billed. On the owner's individual Console account a personal key (`sk-ant-usr…`) was taken by `organizations/me`, but the cost reads answered 404 and the older reports and the key list 403: the Admin API is not for individual accounts, as its documentation says. The owner turned the account into an organization in the Console and made an Admin key. With it, every read answered 200 and every check held. The data was about an hour behind, rows by model name dated ids as well as aliases, and rows by type split token cost into the same five kinds the harness counts. So decision 12's setting must say, where the key is asked for, that an individual account must become an organization first; and the price table of increment 2 takes dated ids._

_Increment 2, 2026-11-24: `src/core/cost.ts` holds the types, `priceOf` (an id, else the id without its date; the entry in force at the call's time) and `costOf` (four parts, a long prompt's rates for the whole call over its line, the input price for a cache write a table gives no rate for). The tables, read that day: Anthropic's 15 models, from the 4.5s up, without Claude Mythos; Gemini's 10, without `gemini-3-pro-preview`, whose price could not be read, and with the two rises Google's page announces, Gemini 4 Carbon and Argon on 2026-12-01 and 3.8 and 3.6 Flash on 2027-01-01, from 00:00 UTC, my guess; the endpoint's, free. Gemini's are the paid tier's: a key on the free tier pays nothing, which the harness cannot tell._

_Increment 4, 2026-11-24: the session half of the panel, drawn as the mockup, and the old panel's code, text, tests and gauge taken out. Tried in the built-in browser against the stand-in at 787, 599, 399, 249 and 199 pixels, dark and light. One change to decision 7: the two-line rows start below 520 pixels, not 360, since at about 500 the full table left an agent's name a few characters; one line stays below 260._

_Increment 5, 2026-11-24: `src/core/rate-limits.ts` folds each model's newest `anthropic-ratelimit-*` headers from `wire_response_started`, named by the model call the request was sent for, and reads a 400 or 429 body from its chunks for a spend limit: the tier's cap by `error_code`, the user's own by its message, with the date access returns. An answered request clears it. The panel's account block, shown once there is something to show, has a card per model ("96% free", the tightest limit, when it is full again) and a card in the waiting colour while paused. Tried in the built-in browser against a scratch stand-in that sent the headers, then four spend-cap refusals, then answered again. Seen there: the harness tried a spend-cap 429 again, as any 429, though it cannot pass until the month turns. Fixed right after, at the owner's word: the Anthropic adapter reads `error_code` from the refusal's body and marks the spend cap as not worth another try; ADR-0016's decision 7 carries a note._

_Increment 6a, 2026-11-24: `ANTHROPIC_ADMIN_KEY` is a setting and a secret, last in the sheet's Anthropic group, whose note says only an organization can make the key. The configuration reads it apart from Anthropic's provider, as `anthropicAdminKey`: the Admin API needs no API key. It is masked in results from the start or from its save. A command never had it: its environment is the user's without any `ANTHROPIC_` name, and the settings file is never in it. Saving it builds no provider again. Nothing reads it until 6b, which must take the key as it stands after a save, not as the run started. Seen while trying it on a scratch run: a key in the file that the environment stood over was not masked, this one or any other. Fixed right after, at the owner's word: every key in the environment and the file is masked, in effect or not, and ADR-0049's decision 9 carries a note._

_Increment 6b, 2026-11-24, split in two since it ran past its size: the reading here, its wiring in 6c. `src/core/account.ts` holds the port, `AccountReader`, whose `readMonth` gives the month in UTC, the dollars spent, each model's share, largest first, and where Anthropic's complete data ends. Anthropic's adapter, `src/providers/anthropic/account.ts`, asks the cost report for the month by model only, and takes the month's sum from the rows, added in cents: the probe found the rows by model add up to the whole to the cent, so a second request would say nothing new. It follows the report's pages up to ten, and refuses a longer report, or a row not in US cents, as a malformed answer rather than give a wrong sum. Its events, `account_read_asked`, `account_read` and `account_not_read`, are defined, and the terminal gives the last two a line; nothing appends them until 6c. Tested against the probe's recorded page through the SDK, with the key nowhere in what the observer saw._

_Increment 6c, 2026-11-24: the read is wired in `main.ts`. It is asked when a session opens in a run that serves the page, the first one and every one the page opens, a chat as well; when a save changes the Admin key, so a wrong key shows while Settings is open; and on `read_account`, the panel's Refresh, which an unset key refuses as `no_account_key`. No timer: the data is an hour or more behind. Without a key nothing is asked or recorded. The reader is made again when a save changes the key or `ANTHROPIC_BASE_URL`, so a read takes the key as it stands; the configuration's `anthropicAdminKey` became `anthropicAccount {adminKey, baseUrl?}`. The read goes to `ANTHROPIC_BASE_URL` when set, as the model calls do, so a stand-in can take it; a gateway that passes only the Messages API would answer it with an error, seen as `account_not_read`. It has 15 seconds, as a list of models does. Tried on a scratch run against a stand-in serving the probe's recorded page: the read at start, on Refresh, refused once the key was cleared, at once when it was set again, and `account_not_read` once the stand-in was stopped; each exchange under its asking, the key in none of the events._

_Increment 7a, 2026-11-25, split in two at the owner's word to finish: the month here, what stands around it in 7b. `applyAccountEvent` in `src/core/account.ts` folds the events for the page: whether a key is known to be set (an asking says so, a save that cleared it says not), the asking waiting, the newest month read and when, and why the newest asking failed. A saved session opened again starts it afresh, so an earlier run's figure does not pass for this one's. The account block now shows while Anthropic is set up or a key is, not only once a response has said anything of the account, and its first card is the month: Anthropic's figure to the cent, "complete to" the time its data is whole to, each model on hover by its listed name, before credits; "reading…" while asked; the figure before it kept, the card in the problem colour and why in its line, when the newest read failed; a dash and "set an Admin key in Settings" without a key. A ↻ beside the heading sends `read_account`, shown with a key and held while a read is asked. Tried in the built-in browser against the stand-in: the month read at start, the stand-in stopped and ↻ pressed, the key cleared and set again, dark and light._

_Increment 7b, 2026-11-25: beside the month, a card for when the spend cap resets, "1 Dec · 00:00 UTC", from the rule Anthropic's rate-limit page gives (00:00 UTC on the first of the next month), counted from the page's clock and replaced by the paused card while a refusal stands. "Billing ↗" beside ↻ sends `open_link` for the Console's Billing page, so the agent opens it in the browser and records it (ADR-0045), with a note when nothing could. Its address, `platform.claude.com/settings/billing`, is a guess: Anthropic's documentation links the Console's other pages on that host, its Limits page at `/usage/limits`, but not Billing; increment 8 confirms it. Under the cards, one line for the other providers set up: "The endpoint: counted as free · Gemini: its API key gives no account data". Tried in the built-in browser with all three providers set up against stand-ins, at the panel's width and at 240 pixels; the link was not clicked, since it would open the owner's own browser._

_Increment 8, 2026-11-25, in the owner's window, after `main` moved and `./update.fish` ran. The session opened with no Admin key and asked nothing; saving the key asked at once (`why: "settings"`), one request and one page, the key `[redacted]` in its record and nowhere in the log. "Billing ↗" opened `platform.claude.com/settings/billing`, and the owner confirmed it is the Billing page: 7b's guess holds. One turn on Opus 5.5 with no tools was priced at $0.0237: 4,135 tokens written to the cache for 5 minutes at $5 a million, 150 output at $20 and 4 input at $4. The page's code gave the same as the sum by hand. It cost more than the cent the brief said, since the system prompt and the tools went to the cache at 1.25 times the input price. Left to check: the month against the Console's Cost page, and the turn against Anthropic's own figure, whose data then ended before the turn._

## Options considered

Where Anthropic's month comes from:

| Option                          | For                                                       | Against                                                                                             |
| ------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| **An Admin key (chosen)**       | Anthropic's own figure, every key and the Console counted | A key that can also manage the organization, kept on disk; 4 to 24 hours behind; organizations only |
| The harness's sums only         | No new key; nothing new sent                              | Misses what was spent outside transparentty; the page holds only the open session's log             |
| Both, with the difference shown | Shows where the two disagree                              | Two figures for one month, and the harness must read every session of the month                     |

The credit balance:

| Option                                   | For                                      | Against                                                 |
| ---------------------------------------- | ---------------------------------------- | ------------------------------------------------------- |
| Entered by the user, counted down (mine) | A balance in view                        | A number the harness cannot check, wrong after a top-up |
| **Left out, a link to Billing (chosen)** | Nothing shown that Anthropic did not say | The balance is a click away, in the browser             |

Prices:

| Option                                  | For                                          | Against                                        |
| --------------------------------------- | -------------------------------------------- | ---------------------------------------------- |
| **A dated table per provider (chosen)** | Money at once; the date says how old it is   | A table to keep; stale prices until it is kept |
| The table with the user's overrides     | A stale price can be fixed without a release | A second place a price comes from              |
| Prices the user enters                  | No table to keep                             | No money until every model is entered          |

## Trade-off analysis

Anthropic's figure is the true one but late; the harness's estimate is live but only as good as its table. The panel shows both, each with its source and its date, and never adds one to the other, so neither passes for the other. The Admin key is the largest cost: it can manage the organization's members and keys, so it is kept as the other keys are, used for one read, and every request it makes is in the log. Leaving the credit balance out keeps the panel to what an API said or the log can prove, at the price of a click to the Console.

## Consequences

- **Easier:** seeing what an agent, a subagent or the harness's own work cost, what the cache saved, how near a rate limit the next request is, and what the month has cost the account.
- **Harder:** the price tables need keeping when prices change, and their date shows when they were last kept. The Admin key is a new secret to guard.
- **Not done:** the credit balance; this key's share of the organization's spend, which would need `api_keys.list` and a match on the key's hint; spend limits, an early-access preview; Anthropic's late figure filled in with the harness's own estimate; Gemini's account; money in the Monitor.

  _Note, 2026-11-25:_ money is now in the Monitor ([ADR-0048](0048-the-monitor-panel-shows-every-agent-live.md), a note on decisions 2 and 4).
  - Each agent's head line shows its cost, this panel's figure for its row, and a click comes here with that agent chosen.
  - Each turn has a Cost.
  - A line at the Monitor's top appears only while the account is paused at a spend limit or a model has less than a tenth of a rate limit left, and it opens this panel.

## Revisit when

- Anthropic offers the credit balance, or the spend limits, to every Console organization.
- A price table is found stale in use: overrides in Settings, or prices read from somewhere.
- The owner's endpoint becomes a paid service, such as one that sells credits.
- Google gives billing to a Gemini API key.
