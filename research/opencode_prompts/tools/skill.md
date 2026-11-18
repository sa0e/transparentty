# skill

Source: `packages/core/src/tool/plugin/skill.ts`. Extracted from the source text, not from a running opencode.

## Tool `skill` (line 39)

```text
Load a specialized skill's instructions and resources into the current conversation when the task at hand matches its description.

The skill ID must match an available skill or a skill explicitly referenced by the user.
```

## Field descriptions

Grouped by the schema constant they sit in (input schemas are what the model fills in).

### `Input`

- `id` (line 13): The ID of an available skill or a skill explicitly referenced by the user
