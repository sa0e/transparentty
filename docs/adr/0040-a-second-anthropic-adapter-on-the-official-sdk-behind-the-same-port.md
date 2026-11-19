# ADR-0040: A second Anthropic adapter on the official SDK, behind the same port

**Status:** Accepted, decisions 2 and 3 superseded by [ADR-0041](0041-anthropic-is-reached-through-the-official-sdk-alone.md) (the SDK is Anthropic's only client, named `anthropic`; the hand-written client is removed)
**Date:** 2026-11-18
**Deciders:** Project owner

## Context

[ADR-0003](0003-raw-http-before-sdk.md) chose, on 2026-11-10, hand-written HTTP and server-sent events first and the official SDK later: "In Milestone 12, add a second Anthropic adapter backed by `@anthropic-ai/sdk` behind the same `Provider` port and run the same contract suite against both." It made the swap a review of [ADR-0002](0002-ports-and-adapters-with-canonical-messages.md) ("anything the SDK adapter cannot express through the port is a flaw in the port") and set a condition: "The SDK-backed adapter must offer the same visibility. If it cannot show the exact request and raw response, that counts against making it the default." On 2026-11-18, with O1 built, the owner opened Milestone 12.

What was found, in the code and in the SDK's own documentation (platform.claude.com, "TypeScript SDK"), with its source where the page was silent:

- **The port** (`src/core/provider.ts`) asks an adapter for `stream(request, {signal, observer})`, an optional `listModels`, its name, settings, rule for reasoning and whether it takes cache markers. The observer comes with each call, so traffic is recorded under the call it belongs to.
- **The contract suite** (`src/providers/contract.test.ts`) already checks every adapter the same way through the port, from recorded replies: every exchange reported, no credential reaching the observer, what may be tried again, a request reader that shows everything sent. A new adapter adds a row.
- **The SDK's client takes a custom `fetch`** (`new Anthropic({ fetch })`), so its requests can pass through the harness's observing `fetch` and every byte can still reach the log.
- **It retries by itself,** twice by default, on connection errors and on 408, 409, 429 and 5xx; `maxRetries: 0` switches that off. It times out after 10 minutes by default. Without a `baseURL` it reads `ANTHROPIC_BASE_URL` from the environment.
- **Its errors:** `APIError` with `status`, `headers` and `requestID`, and its subclasses by status; `APIConnectionError` and `APIConnectionTimeoutError`; `APIUserAbortError` for an aborted request.
- **Its version** on its repository's main branch is 1.10.0; version 1.0.0 was the first to send API version `2026-10-21`, the one the hand-written client sends.
- **`src/` has no run-time dependency** today; the window and the desktop shell have their own, each in an ADR.

The brief drew the core asking through the port, two Anthropic adapters that share the request body and the mapping of events, the SDK's HTTP and stream parsing on one side and ours on the other, and the harness's observing `fetch` under both; it asked three questions.

## Decision

The owner's, from the brief, each the recommended option:

1. **The SDK is a run-time dependency of `src/`, imported only by its adapter,** `src/providers/anthropic-sdk/`; the core stays without one. This is the one exception to "`src/` has no run-time dependency", and `CLAUDE.md` says so when the dependency is added.
2. **The SDK adapter is a provider of its own, `anthropic-sdk`,** beside `anthropic`, switched on by a setting and set up from Anthropic's key: New agent's model picker then offers both, so the same prompt can go both ways in the window.
3. **The hand-written client stays the default, and what becomes of the two is decided after the review** of the last increment.

Mine, shown in the brief:

4. **The two adapters share the request body and the mapping of events.** `toMessagesRequest` builds what both send; the SDK's stream events have the wire's JSON shape, so the same mapping turns them into the core's `StreamEvent`s. What is the SDK's own is HTTP, the parsing of the stream, and its errors.
5. **The SDK sends through the harness's observing `fetch`,** made for each call, so its traffic is reported to that call's observer as the hand-written client's is (ADR-0005): the exact request, the response's status and headers, and its chunks, credentials redacted.
6. **Its own retries are off** (`maxRetries: 0`): the harness's retries are events (ADR-0016), and a retry inside the SDK would be one the user cannot see.
7. **Its own timeout is off:** the harness's watch for silence ends a call that goes quiet (ADR-0017).
8. **The key and the base URL are passed explicitly,** so the SDK reads nothing from the environment by itself.
9. **Its errors are mapped to the core's:** an `APIError` to an `ApiError` with its status, error type, request id and `retry-after`; a connection error to a `NetworkError`; an abort to the stop the core already expects. The harness's rules for trying again then hold as they are.
10. **The model list is read through the SDK too,** and mapped as the hand-written client's is.
11. **The contract suite gains a row for it,** fed the same recorded replies through a fake `fetch`.
12. **Installing the SDK is a download,** asked for before it is run, in increment 1.

The increments:

1. **The adapter:** the dependency, `src/providers/anthropic-sdk/`, the error mapping, the model list, and its row in the contract suite. Tested from the recorded replies.
2. **Choosing it:** the provider `anthropic-sdk` set up by a setting, offered in the model picker; tried in the window offline.
3. **A live comparison:** the same requests through both adapters, a text reply, a tool call and reasoning, comparing the bytes each sent and the events each produced; briefed with its cost first.
4. **The review:** what the port could not express, what differed, and what the owner decides for the two.

_Increment 1, 2026-11-18, the adapter, with `@anthropic-ai/sdk` 1.5.0 installed at the owner's yes, pinned, two weeks old: `AnthropicSdkProvider` and the shared `observedFetch`, written from the installed package's own types. It kept 51 of the contract suite's 54 checks at once. Two checks were stricter than their purpose and now hold for every adapter by what they mean: `fetch` is given a signal the call's stop sets off, the SDK's own tied to the call's; a call stopped before it starts may report nothing, since the SDK never sends it. The third was the mapping's, fixed: a refused connection keeps what `fetch` threw. Found for the review: the SDK sends the key as a bearer token, which the redaction covers; it sends `x-stainless-*` headers naming the machine's operating system, processor and runtime, and its own `user-agent`; its stream skips a record with no `event:` line._

_Increment 2, 2026-11-19, choosing it: `ANTHROPIC_SDK=on` in `.env`, the owner's choice against always on with the key and a switch in the page, offers Anthropic a second time as `anthropic-sdk`, right after `anthropic` and with its settings; the page needed nothing, since the model picker draws a group for each provider offered. Reading the SDK's constructor showed it reads two variables whatever it is given: `ANTHROPIC_WEBHOOK_SIGNING_KEY`, which `webhookKey: null` now stops, and `ANTHROPIC_CUSTOM_HEADERS`, which it adds to every request and no option stops; so, by the owner's choice, the harness refuses to start while that variable is set and the SDK is on. Decision 8 had covered only the key and the base URL; with these two measures, nothing the SDK reads from the environment can change a request. Tried offline in the window, both adapters answering in one session._

_Increment 3, 2026-11-19, the live comparison ([the note](../research/2026-11-19-sdk-comparison.md)): a text reply, a tool call and reasoning, each through both adapters, about 2.4 cents, and each adapter's received bytes replayed offline through the other's parser, as the owner chose. The bodies were identical, all six replays gave the same events, an unknown model's 404 became the same `ApiError` through either, and the model lists matched; only the request headers differ. The port expressed everything the SDK needed. Found for the review: the log shows only the headers an adapter's own code sets, so those the runtime's `fetch` adds are never shown, for both adapters._

_Increment 4, 2026-11-19, the review, in [ADR-0041](0041-anthropic-is-reached-through-the-official-sdk-alone.md) and [its page](../../research/2026-11-19-sdk-review.html): the port expressed everything the SDK needed, and the visibility ADR-0003 asked for held. The brief recommended keeping both with ours the default; the owner chose the SDK as Anthropic's only client, under the name `anthropic`, with its headers left as it sends them. Built in two steps, the switch and then the removal; the SDK adapter now lives in `src/providers/anthropic/provider.ts`, the files this record names under `anthropic-sdk/` having moved there._

## Options considered

### Option A: a second adapter on the SDK, beside the hand-written one (chosen)

| Dimension    | Assessment                                                                   |
| ------------ | ---------------------------------------------------------------------------- |
| Fit          | Tests the port with a different implementation, as ADR-0003 planned          |
| Correctness  | Two implementations of HTTP and streaming to compare on the same replies     |
| Transparency | Kept: the SDK sends through the harness's observing `fetch`, its retries off |

### Option B: the SDK in a package of its own, as the window and the shell have

| Dimension | Assessment                                                                          |
| --------- | ----------------------------------------------------------------------------------- |
| Fit       | `src/` stays without a dependency, at the cost of a third package to keep; declined |

### Option C: the SDK in tests and scripts only

| Dimension | Assessment                                                                             |
| --------- | -------------------------------------------------------------------------------------- |
| Fit       | Proves the port without shipping it, but nothing in the window could compare; declined |

### Option D: replace the hand-written client with the SDK

| Dimension    | Assessment                                                                 |
| ------------ | -------------------------------------------------------------------------- |
| Transparency | Only once the SDK is shown to give the same visibility; left to the review |

## Trade-off analysis

One dependency in `src/`, confined to its adapter, is the price of testing the port against code we did not write; the core stays pure, and the rule's exception is written down. A provider of its own doubles the model picker's Anthropic models when it is switched on, which is why it is off unless asked for; the gain is the same prompt answered both ways in the window. Sharing the request body and the event mapping makes the comparison about HTTP and streaming, not about two ways of writing the same JSON.

## Consequences

- **Easier:** cross-checking the hand-written client on live and recorded replies; trying a vendor feature through the SDK.
- **Harder:** a dependency to keep current, and the SDK's own changes to read.
- **Not done:** an SDK for the OpenAI-compatible endpoint; a switch on the page for the setting, which the page's provider list makes less pressing.

## Revisit when

- The SDK adapter cannot express something through the port: then the port changes, as ADR-0003 foresaw.
- The SDK shows the same exact requests and responses through the observing `fetch`: then whether it becomes the default.
- The SDK starts doing something the observing `fetch` cannot see.
