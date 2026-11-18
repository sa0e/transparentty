# automation_create, automation_list, automation_pause, automation_resume, automation_delete, automation

Source: `packages/core/src/tool/plugin/automation.ts`. Extracted from the source text, not from a running opencode.

## Tool `automation_create` (line 84)

```text
Run a prompt or Code Mode action on a timer or a connected MCP server's push event. A prompt can target this session, another session in this project or a new subagent child. Code runs without a model and can return one send: { send: { prompt } } steers this session; add to: { subagent } inside send for a permitted quiet child. Omit send to stay quiet.
```

## Tool `automation_list` (line 96)

```text
List this project's automations with their status and next run, and the current time.
```

## Tool `automation_pause` (line 113)

```text
Pause an automation. It keeps its settings and does not run until resumed.
```

## Tool `automation_resume` (line 126)

```text
Resume a paused automation. A missed `at` runs once; repeating timers resume at their next slot. Event watches request replay from their saved cursor.
```

## Tool `automation_delete` (line 140)

```text
Delete an automation for good.
```

## Tool `automation` (line 158)

```text
create an automation, or list, pause, resume and delete this project's automations
```

## Field descriptions

Grouped by the schema constant they sit in (input schemas are what the model fills in).

### `ListOutput`

- `now` (line 35): The current time, in UTC.

### `IDInput`

- `id` (line 40): Automation id from automation_list.
