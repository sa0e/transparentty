# shell

Source: `packages/core/src/tool/plugin/shell.ts`. Extracted from the source text, not from a running opencode.

## Tool `shell` (line 378)

Parts of this description depend on run time. An expression is shown as `${…}`, its source. Where lines are added only under a condition, the default case is shown (for example, Code Mode off).

```text
${description(undefined, codeMode)}
```

The function that builds it:

```ts
const description = (shell?: string, codeMode = false) =>
  [
    "Execute a shell command and return its output.",
    ...(shell ? [`Commands run on ${OS} using ${shell}.`] : []),
    "Quote file paths containing spaces or special characters.",
    "Prefer dedicated tools over shell commands when possible.",
    "When output is large, the full result is saved to a file and a truncated preview is returned.",
    "Rely on automatic truncation unless filtering the output is more useful.",
    "Commands still running after their timeout move to the background.",
    // Code Mode has no background parameter.
    ...(codeMode ? [] : ["Background commands return immediately, and you will be notified when they complete."]),
    "The current session ID is available in the OPENCODE_SESSION_ID environment variable.",
  ].join(" ")
```

## Field descriptions

Grouped by the schema constant they sit in (input schemas are what the model fills in).

### `timeoutInput`

- `(the schema itself)` (line 59): Optional timeout in milliseconds (default ${foreground}). When it expires, a foreground command moves to the background and a background command is stopped.

### `Input`

- `command` (line 63): Shell command string to execute
- `workdir` (line 65): Working directory to execute the command in. Defaults to the current working directory. When possible, avoid changing directories in the command and set the working directory here instead.
- `background` (line 70): Run the command in the background and return immediately (useful for dev servers and long-running builds). You do not need to use '&' at the end of the command when using this parameter. You will be notified when it completes. DO NOT poll for completion.

### `StructuredOutput`

- `shellID` (line 82): Present only while the command is still running in the background. You will be notified when it exits. A result without shellID is final.
- `exitCode` (line 86): The exit code once the command has exited: 0 means success. null while it is still running, or when a signal ended it.
- `signal` (line 89): The signal that ended the command, if any
- `output` (line 91): Combined stdout and stderr as one string; there are no separate stdout or stderr fields. While shellID is present it is a notice instead, and the output streams to outputPath.
- `outputPath` (line 95): File with the full output, when output was truncated or the command is running in the background
- `pid` (line 98): Process ID while the command is running in the background
- `wallTimeSeconds` (line 100): Seconds since the command started
