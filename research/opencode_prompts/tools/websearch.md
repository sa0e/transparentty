# websearch

Source: `packages/core/src/tool/plugin/websearch.ts`. Extracted from the source text, not from a running opencode.

## Tool `websearch` (line 51)

Parts of this description depend on run time. An expression is shown as `${…}`, its source. Where lines are added only under a condition, the default case is shown (for example, Code Mode off).

```text
Search the web using the user's selected search integration. Use this for current information beyond knowledge cutoff.

The current year is ${new Date().getFullYear()}. Use this year when searching for recent information or current events.
```

## Field descriptions

Grouped by the schema constant they sit in (input schemas are what the model fills in).

### `Input`

- `query` (line 28): Websearch query
