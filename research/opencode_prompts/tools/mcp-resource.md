# list_mcp_resources, read_mcp_resource

Source: `packages/core/src/tool/plugin/mcp-resource.ts`. Extracted from the source text, not from a running opencode.

## Tool `list_mcp_resources` (line 18)

```text
List documents, records, and other data exposed by MCP servers. Use this when the user refers to something that is not a local file, such as a URI with a custom scheme, then load a match with read_mcp_resource. Each entry names the server to read it from. Templates are resources addressed by a parameter such as a record ID; fill in the uriTemplate placeholders before reading.
```

## Tool `read_mcp_resource` (line 48)

```text
Read one MCP resource by server and URI. Not for local files. Always return the full contents rather than slicing or filtering them; oversized output is truncated automatically and the full content is saved to a file you can read. Images and PDFs are shown to you directly.
```

## Field descriptions

Grouped by the schema constant they sit in (input schemas are what the model fills in).

### `Plugin`

- `effect.input.server` (line 25): MCP server name as configured. Omit to list every server.
- `effect.input.server` (line 55): The server field of the discovered resource.
- `effect.input.uri` (line 58): Exact resource URI from discovery, an expanded uriTemplate, or the user.
