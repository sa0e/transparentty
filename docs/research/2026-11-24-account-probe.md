# Anthropic's Admin API, asked for the month's cost

Three runs on 2026-11-24, for [ADR-0056](../adr/0056-the-usage-panel-shows-money-each-agents-cost-and-the-accounts-month.md)'s first increment. The question was whether the harness can read what the owner's account has spent this month from Anthropic itself, and in what shape, before the Usage panel is built on it.

- **Script:** `scripts/probe-account.ts`. What it asks and how it reads the answers is built and tested in `scripts/probe-account-plan.ts`. It goes through the SDK, 1.5.0, with the program's observing `fetch`, as the harness will.
- **Raw results:** [`2026-11-24-account-probe.json`](2026-11-24-account-probe.json), the third run's: statuses, headers and the shape of each answer, no amount, its ids replaced. The first two runs' files were written over; what they found is from their terminal output, pasted by the owner.
- **Recording:** `test/fixtures/anthropic/analytics-cost.json`, the first page of each cost read, with made-up amounts and counts and its ids replaced, for the adapter's tests in increment 6b.
- **Cost:** nothing. Every request is a GET to the Admin API, and none is billed.
- **The owner's figures** were printed in their terminal only and are not written here. They set them against the Console's Cost page.

## The runs

| Run | Key                     | Account              | `organizations/me`   | The cost reads (new API) | The older reports          | The key list |
| --- | ----------------------- | -------------------- | -------------------- | ------------------------ | -------------------------- | ------------ |
| 1   | personal, `sk-ant-usr…` | individual           | 200, an organization | 404 Not found            | not asked                  | not asked    |
| 2   | the same                | individual           | 200                  | 404 Not found            | 403, "Missing permissions" | 403          |
| 3   | Admin, `sk-ant-admin…`  | converted, see below | 200                  | 200                      | 200                        | 200          |

**An individual Console account cannot read its cost.** The Admin API documentation says so ("It isn't available … to individual Console accounts"), and runs 1 and 2 showed it: the personal key was taken, and `organizations/me` called the account an organization, but every other read was refused. The new endpoints answered 404, the older ones and the key list 403, all with `x-should-retry: false`. A 404 here means "not for you", not "no such path": the beta header was on every request.

**To make an Admin key, the owner turned the account into an organization** in the Console, which they described as converting it to a "team" account; only then did the Admin keys page let them make one. The documentation does not say what the change does to billing or credits, or whether it can be undone. Run 2 was not repeated with the personal key after the change.

## What the third run found

**Each of the four reads answered 200, and every check held:** the whole is one row; every amount is a decimal string of cents with six places, in USD; the rows by model, and by cost and token type, add up to the whole to the cent. `amount` and `list_amount` were the same on every row, to the cent as printed: no discount showed on this account.

**The data was about 1 hour 15 minutes behind,** not the 4 hours the documentation calls typical. The run was at 01:12 UTC and `data_refreshed_at` said 23:57:24 UTC. With no bucket width, the whole row's `ending_at` was rounded down to the hour, 01:00.

**Rows by model name the model as the API answered it,** a dated id among them: `claude-opus-5-5`, `claude-haiku-4-5-20251001`, `claude-sonnet-5-5`, `claude-haiku-5-5`. A model whose cost this month is under a cent still has its row, $0.00 to the cent. The price table of increment 2 must take a dated id as well as its alias.

**Rows by type split token cost five ways,** and give three other kinds of cost on their own, each $0.00 to the cent here:

| `cost_type`      | `token_type`                               |
| ---------------- | ------------------------------------------ |
| `tokens`         | `uncached_input_tokens`                    |
| `tokens`         | `output_tokens`                            |
| `tokens`         | `cache_read_input_tokens`                  |
| `tokens`         | `cache_creation.ephemeral_5m_input_tokens` |
| `tokens`         | `cache_creation.ephemeral_1h_input_tokens` |
| `web_search`     | none                                       |
| `code_execution` | none                                       |
| `session_usage`  | none                                       |

These are the same five kinds the harness already counts in `UsageReport`, so the panel can set Anthropic's split beside its own estimate's. Thinking is not a kind of its own: it is in `output_tokens`, as the harness counts it.

**The rows carry fields SDK 1.5.0's types do not name:** `slack_conversation_type` and `teams_channel_id`, `null` here. The reader of increment 6b reads the fields it needs and nothing else, so a field added later changes nothing.

**The older reports answer too.** `cost_report` and `usage_report/messages` gave 7 daily buckets each from the 1st (their default page), each bucket holding `results`. The new endpoints are enough, so the older ones stay unused.

**The Admin API has rate limits of its own,** in the same headers as the Messages API: 100 requests a minute for `organizations/me` and the key list, 60 for the analytics endpoints, and 90 for the older reports, which refill an hour after the request. A read when a session opens and on Refresh stays far inside them.

**The SDK sends the key as `authorization: Bearer`,** and the Admin API takes it.

## What it changes

- **The design holds:** the harness can read Anthropic's own figure for the month, whole, by model and by kind of token, with an Admin key, as ADR-0056 decided.
- **An Admin key needs an organization.** Settings must say so where the key is asked for: an individual account must become an organization first, which the Console does.
- **The panel can show the data's age as Anthropic gives it,** from `data_refreshed_at`; on this run it was close to an hour, not a day.
- **The price table takes dated model ids.**
