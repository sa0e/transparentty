# question

Source: `packages/core/src/tool/plugin/question.ts`. Extracted from the source text, not from a running opencode.

## Tool `question` (line 56)

```text
Use this tool when you need to ask the user questions during execution. This allows you to:
1. Gather user preferences or requirements
2. Clarify ambiguous instructions
3. Get decisions on implementation choices as you work
4. Offer choices to the user about what direction to take.

Usage notes:
- A "Type your own answer" option is added automatically; don't include a separate option for free form answers
- Set `multiple: true` to allow selecting more than one option
- If you recommend a specific option, make that the first option in the list and add "(Recommended)" at the end of the label
```

## Field descriptions

Grouped by the schema constant they sit in (input schemas are what the model fills in).

### `Input`

- `questions` (line 24): Questions to ask
