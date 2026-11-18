# read

Source: `packages/core/src/tool/plugin/read.ts`. Extracted from the source text, not from a running opencode.

## Tool `read` (line 54)

Parts of this description depend on run time. An expression is shown as `${…}`, its source. Where lines are added only under a condition, the default case is shown (for example, Code Mode off).

```text
Read the contents of a file or directory. Supports text files, images, and PDFs. Each text line is prefixed by its 1-based line number as <line>: <content>. The prefix is for reference and is not part of the file content. Directory entries are returned one per line. Use offset and limit to read large files or directories in sections. Prefer one larger read over many small slices, and use grep to find specific content in large files.
```

## Field descriptions

Grouped by the schema constant they sit in (input schemas are what the model fills in).

### `LocationInput`

- `path` (line 24): File or directory to read
- `offset` (line 26): The line or directory entry to start reading from (1-based)
- `limit` (line 29): The maximum number of lines or directory entries to read (defaults to and capped at 2000)
