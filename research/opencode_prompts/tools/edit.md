# edit

Source: `packages/core/src/tool/plugin/edit.ts`. Extracted from the source text, not from a running opencode.

## Tool `edit` (line 273)

```text
Edit the contents of a file by finding and replacing exact text. When editing text from Read output, preserve the exact indentation (tabs or spaces) and omit the line-number prefix, such as `1: `. Never include the prefix in oldString or newString. Write line breaks as \n; the file's existing CRLF or LF line endings are matched and preserved. To change line endings themselves, make oldString and newString differ only in \r; that edit applies to the exact bytes. If there is no exact match, the edit retries while ignoring typographic quote, dash, and space variants, then trailing whitespace on each line. The edit fails if oldString is not found. By default, oldString must identify a UNIQUE location. Multiple matches FAIL unless replaceAll is true. Add more surrounding context to disambiguate, or set replaceAll to true to replace every occurrence. Use replaceAll when the change should apply to every occurrence, such as renaming a variable.
```

## Field descriptions

Grouped by the schema constant they sit in (input schemas are what the model fills in).

### `Input`

- `path` (line 28): File to edit
- `oldString` (line 30): Exact text to find and replace
- `newString` (line 31): Text to replace oldString with (must differ from oldString)
- `replaceAll` (line 33): Whether to replace every occurrence of oldString. When false, oldString must match exactly once. Defaults to false.
