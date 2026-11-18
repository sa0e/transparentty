# write

Source: `packages/core/src/tool/plugin/write.ts`. Extracted from the source text, not from a running opencode.

## Tool `write` (line 45)

```text
Writes a file to the local filesystem, overwriting if one exists.

Missing parent directories are created automatically.

Use this tool to create new files or overwrite existing files. For partial changes, use the edit tool instead.
```

## Field descriptions

Grouped by the schema constant they sit in (input schemas are what the model fills in).

### `Input`

- `path` (line 22): Path to the file to write to
- `content` (line 24): Content to write to the file
