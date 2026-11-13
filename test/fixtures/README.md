# Test fixtures

Recorded or hand-written examples of what providers send, used so tests never need a network.

The streaming recording was made on 2026-11-11 with `scripts/record-stream.ts`, from `claude-opus-5-5` with the prompt "Say hi in five words". The message `id` and the thinking block's `signature` were replaced with placeholders. It is the response body as one piece of text; where the network split it into chunks was not recorded.

| File                                       | What it shows                                                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `anthropic/stream-thinking-summarized.sse` | `stream: true` with summarized thinking: a thinking block then a text block, one `ping`, and usage reported twice. |

The OpenAI-compatible recordings were made on 2026-11-13 with `scripts/probe-openai-second.ts`, from the owner's local endpoint and the first model it lists (Milestone 4, increment 1). The endpoint's ids for a completion and for a tool call were replaced with placeholders. Each is the response body as one piece of text.

| File                                     | What it shows                                                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `openai-compatible/stream-reasoning.sse` | "Say hi in five words." with token counts asked for: reasoning in `reasoning_content`, then the answer       |
| `openai-compatible/stream-tool-call.sse` | "What time is it in Oslo? Use the tool." with one made-up tool, `get_time`: the call as the model streams it |

The recordings of two tool calls were made on 2026-11-13 with `scripts/probe-tools.ts`, from `claude-opus-5-5` and from the owner's local endpoint (Milestone 5, increment 1; [the answers](../../docs/research/2026-11-13-tool-calls-probe.md)). Both were offered one made-up tool, `clock`, with an optional `zone`. A message's id is `msg_01RecordedStream`, a signature the placeholder the first recording uses, an Anthropic call's id `toolu_01Recorded1` and so on, and an endpoint call's id `recordedCall1` and so on, each the same wherever it appears.

| File                                                 | What it shows                                                                                               |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `anthropic/stream-tool-calls-two-cities.sse`         | "What time is it in Oslo and in Tokyo? Use the tool.": two `tool_use` blocks, no reasoning, stop `tool_use` |
| `anthropic/stream-after-tool-results.sse`            | The same reply sent back with a made-up result for each call: reasoning, then the answer, stop `end_turn`   |
| `openai-compatible/stream-tool-calls-two-cities.sse` | The same prompt: reasoning, then two calls by `index`, finish `tool_calls`                                  |

`fake-clock.ts` is not a recording but a helper: a clock and a wait that a test moves by hand, for code that is handed its time from outside (`src/core/silence.ts`, the turn's retries).

`wire.ts` is a helper as well: stand-ins for `fetch`, response bodies cut into pieces, and an observer that keeps every report, shared by the tests of the stream code, of each client and of the contract suite.

`conversation.ts` is a helper too: it builds an event log the way the turn does, recording each call's choice before its reply, with turns that can be asked, failed, and have items removed and restored.

When adding a recording, strip anything secret or account-specific first. Record only the body; response headers carry account identifiers.

Two recordings of non-streaming responses were removed on 2026-11-11 together with the non-streaming call. They are in the git history as `anthropic/message-basic.json` and `anthropic/message-thinking-summarized.json`.
