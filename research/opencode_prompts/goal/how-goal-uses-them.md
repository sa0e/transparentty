# How /goal fills its templates

The four `.txt` files in this folder have `${…}` placeholders, filled by `render` (second range). The objective is always escaped and wrapped. Other uses in `plugin/goal.ts`: the judge at line 109, a continuation at 204, the reminder at 231, the kickoff at 415.

`packages/core/src/plugin/goal.ts`, lines 443–453:

```ts
function continuation(goal: State, feedback: ReadonlyArray<string | undefined>) {
  return render(CONTINUATION, {
    objective: escape(goal.objective),
    feedback: feedback.filter(Boolean).join("\n"),
  })
}

// Every goal prompt wraps the objective the same way, so this marks the objective as visible to the model.
function objectiveBlock(objective: string) {
  return `<untrusted_objective>\n${escape(objective)}\n</untrusted_objective>`
}
```

`packages/core/src/plugin/goal.ts`, lines 486–488:

```ts
function render(template: string, values: Record<string, string>) {
  return template.replace(/\$\{(\w+)\}/g, (match, key: string) => values[key] ?? match)
}
```
