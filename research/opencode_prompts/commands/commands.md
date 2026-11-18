# The built-in slash commands

`/init` and `/review` send `initialize.txt` and `review.txt` as the user's prompt, with `${path}` replaced by the project folder. `automation.txt` is used by the automation tool (`tool/plugin/automation.ts`).

`packages/core/src/plugin/command.ts`, lines 28–54:

```ts
    yield* ctx.command.transform((editor) => {
      editor.add({
        name: "init",
        description: "guided AGENTS.md setup",
        execute: (input) =>
          ctx.session
            .prompt({
              ...input.prompt,
              sessionID: input.sessionID,
              text: append(PROMPT_INITIALIZE.replace("${path}", location.project.directory), input.prompt.text),
              delivery: input.delivery,
            })
            .pipe(Effect.asVoid),
      })
      editor.add({
        name: "review",
        description: "review changes [commit|branch|pr], defaults to uncommitted",
        execute: (input) =>
          ctx.session
            .prompt({
              ...input.prompt,
              sessionID: input.sessionID,
              text: append(PROMPT_REVIEW.replace("${path}", location.project.directory), input.prompt.text),
              delivery: input.delivery,
            })
            .pipe(Effect.asVoid),
      })
```
