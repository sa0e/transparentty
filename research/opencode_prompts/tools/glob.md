# glob

Source: `packages/core/src/tool/plugin/glob.ts`. Extracted from the source text, not from a running opencode.

## Tool `glob` (line 66)

```text
Search file paths using a glob pattern (examples: "**/*.ts", "src/**/*.tsx").
```

## Field descriptions

Grouped by the schema constant they sit in (input schemas are what the model fills in).

### `Input`

- `pattern` (line 23): Glob pattern to match files against
- `path` (line 25): Directory to search. Defaults to the current working directory.
- `hidden` (line 28): Include hidden files and directories (default: false).
- `limit` (line 31): Maximum number of matching files to return (default: ${FileSystem.DEFAULT_SEARCH_LIMIT})
