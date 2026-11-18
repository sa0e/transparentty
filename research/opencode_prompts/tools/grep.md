# grep

Source: `packages/core/src/tool/plugin/grep.ts`. Extracted from the source text, not from a running opencode.

## Tool `grep` (line 84)

```text
Search file contents using ripgrep's regular expression syntax or literal text matching. Use it to locate specific code, symbols, or text patterns, and narrow searches with `path` or `include`. Returns matching file paths, line numbers, and line previews.
```

## Field descriptions

Grouped by the schema constant they sit in (input schemas are what the model fills in).

### `Input`

- `pattern` (line 25): Regular expression or literal text to match in file contents.
- `path` (line 28): File or directory to search. Defaults to the current working directory.
- `include` (line 31): Glob pattern to filter files (for example, "*.js" or "*.{ts,tsx}")
- `literal` (line 34): Treat `pattern` as exact text instead of a regular expression (default: false).
- `caseSensitive` (line 37): Use case-sensitive matching (default: true).
- `limit` (line 40): Maximum number of matching lines to return (default: ${FileSystem.DEFAULT_SEARCH_LIMIT})
