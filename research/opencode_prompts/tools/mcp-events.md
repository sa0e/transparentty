# list_mcp_events

Source: `packages/core/src/tool/plugin/mcp-events.ts`. Extracted from the source text, not from a running opencode.

## Tool `list_mcp_events` (line 34)

```text
List the events an MCP server sends. Use one as an automation's event trigger.
```

## Field descriptions

Grouped by the schema constant they sit in (input schemas are what the model fills in).

### `EventType`

- `args` (line 16): JSON Schema of the trigger's args
- `data` (line 20): JSON Schema of the data each event carries

### `Plugin`

- `effect.input.server` (line 39): MCP server name as configured
