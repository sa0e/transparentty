# Test fixtures

Recorded or hand-written examples of what providers send, used so tests never need a network.

Both recordings below were made on 2026-11-10 from `claude-opus-5-5` with the prompt "Say hi in five words". In each, the message `id` and the thinking block's `signature` were replaced with placeholders.

| File                                         | What it shows                                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `anthropic/message-basic.json`               | No thinking setting sent: the thinking block comes back with empty text.                          |
| `anthropic/message-thinking-summarized.json` | `thinking: {type: "adaptive", display: "summarized"}` sent: the block carries a readable summary. |

The streaming recording was made on 2026-11-11 with `scripts/record-stream.ts`, same model and prompt, with the same two fields replaced. It is the response body as one piece of text; where the network split it into chunks was not recorded.

| File                                       | What it shows                                                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `anthropic/stream-thinking-summarized.sse` | `stream: true` with summarized thinking: a thinking block then a text block, one `ping`, and usage reported twice. |

When adding a recording, strip anything secret or account-specific first. Record only the body; response headers carry account identifiers.
