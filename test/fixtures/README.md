# Test fixtures

Recorded or hand-written examples of what providers send, used so tests never need a network.

The streaming recording was made on 2026-11-11 with `scripts/record-stream.ts`, from `claude-opus-5-5` with the prompt "Say hi in five words". The message `id` and the thinking block's `signature` were replaced with placeholders. It is the response body as one piece of text; where the network split it into chunks was not recorded.

| File                                       | What it shows                                                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `anthropic/stream-thinking-summarized.sse` | `stream: true` with summarized thinking: a thinking block then a text block, one `ping`, and usage reported twice. |

`fake-clock.ts` is not a recording but a helper: a clock and a wait that a test moves by hand, for code that is handed its time from outside (`src/core/silence.ts`, the turn's retries).

`conversation.ts` is a helper too: it builds an event log the way the turn does, recording each call's choice before its reply, with turns that can be asked, failed, and have items removed and restored.

When adding a recording, strip anything secret or account-specific first. Record only the body; response headers carry account identifiers.

Two recordings of non-streaming responses were removed on 2026-11-11 together with the non-streaming call. They are in the git history as `anthropic/message-basic.json` and `anthropic/message-thinking-summarized.json`.
