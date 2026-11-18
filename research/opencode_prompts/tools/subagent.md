# subagent

Source: `packages/core/src/tool/plugin/subagent.ts`. Extracted from the source text, not from a running opencode.

## Tool `subagent` (line 103)

```text
Spawns an agent in a child session to work on the specified task.
Subagents always run in the background: the call returns immediately with a sessionID, and you receive a `<subagent>` message each time the child goes idle, including after later work.
Keep working on non-overlapping tasks, or briefly tell the user what you launched and end your response. Do not sleep, poll, or proactively check on the child's progress.
New child sessions start with fresh context, so include all relevant context and instructions when you don't pass a sessionID.
Pass the returned sessionID to continue that specific child conversation. A follow-up to a running child joins its current run.
```

## Field descriptions

Grouped by the schema constant they sit in (input schemas are what the model fills in).

### `Input`

- `agent` (line 32): The type of specialized agent to use for this task. If the user asks for a subagent by a name that is not one of the available subagents, they most likely mean a model: pick a suitable agent and pass the name through the model parameter instead.
- `description` (line 35): A short 3-5 word label for the task, displayed to the user
- `prompt` (line 36): The task for the subagent to perform
- `model` (line 38): NEVER set this unless the user explicitly asks for a particular model or variant. It must be a chat model; image and decision models can't run subagents. The value is written as "providerID/modelID", or "providerID/modelID#variant" to include a variant. Do not guess the ID: look the model up with the models tool, filtering to your own provider first.
- `sessionID` (line 42): Send a follow-up to an existing subagent, running or finished. Omit to start a new one.
