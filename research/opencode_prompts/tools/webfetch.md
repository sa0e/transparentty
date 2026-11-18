# webfetch

Source: `packages/core/src/tool/plugin/webfetch.ts`. Extracted from the source text, not from a running opencode.

## Tool `webfetch` (line 143)

```text
Fetch content from an HTTP or HTTPS URL and return it as text, markdown, or HTML. Markdown is the default.

Use a more targeted tool when one is available. This tool is read-only. Large text results may be replaced with a preview while the complete output is retained in managed storage.
```

## Field descriptions

Grouped by the schema constant they sit in (input schemas are what the model fills in).

### `Input`

- `url` (line 28): The HTTP or HTTPS URL to fetch content from
- `format` (line 30): The format to return the content in. Defaults to markdown.
- `timeout` (line 33): Optional timeout in seconds (maximum: ${MAX_TIMEOUT_SECONDS})
