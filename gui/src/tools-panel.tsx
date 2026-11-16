import type { ToolListing } from "../../src/core/agent-event.ts";
import { applyHistoryEvent, EMPTY_HISTORY } from "../../src/core/history.ts";
import { useSession } from "./session.ts";
import { fieldKindText, firstLine, sizeText, toolsSummaryText, toolUseText } from "./text.ts";
import {
  applyRunStartEvent,
  applyToolsEvent,
  fieldsOf,
  NO_TOOLS,
  sizeOfTool,
  type ToolUse,
  useOf,
} from "./tools.ts";
import { useFold } from "./use-fold.ts";

/**
 * The tools this run offers with every request, as it listed them when it
 * started: what each says it does, its input, whether it only reads, and how
 * it was used so far. Read-only.
 */
export function ToolsPanel() {
  const { store } = useSession();
  const tools = useFold(store, applyToolsEvent, NO_TOOLS);
  const since = useFold(store, applyRunStartEvent, 0);
  const history = useFold(store, applyHistoryEvent, EMPTY_HISTORY);
  const use = useOf(history, since);
  const characters = tools.reduce((sum, tool) => sum + sizeOfTool(tool), 0);
  return (
    <section className="panel" aria-label="Tools">
      <div className="detail">
        <p className="note">{toolsSummaryText(tools.length, characters)}</p>
        {tools.map((tool) => (
          <ToolEntry key={tool.name} tool={tool} use={use.get(tool.name)} />
        ))}
      </div>
    </section>
  );
}

/** One tool, folded to its name and what it says it does, open to its input, its use and its schema. */
function ToolEntry({ tool, use }: { tool: ToolListing; use: ToolUse | undefined }) {
  const fields = fieldsOf(tool.inputSchema);
  return (
    <details className="toolentry">
      <summary className="toolsummary">
        <span className="toolname">{tool.name}</span>
        <span className={`access ${tool.readOnly ? "reads" : "changes"}`}>
          {tool.readOnly ? "read-only" : "asks first"}
        </span>
        <span className="toolsize">{sizeText(sizeOfTool(tool))}</span>
        {/* Text is always given to React as text, never as markup, so nothing a tool says can run. */}
        <span className="tooldescription">{tool.description}</span>
      </summary>
      <h2>Input</h2>
      {fields === undefined && (
        <p className="note">This schema is not one the panel can read into fields; it is below.</p>
      )}
      {fields?.length === 0 && <p className="note">None.</p>}
      {fields !== undefined && fields.length > 0 && (
        <table className="fields">
          <tbody>
            {fields.map((field) => (
              <tr key={field.name}>
                <td className="fieldname">{field.name}</td>
                <td className="fieldkind">{fieldKindText(field)}</td>
                <td>{field.description ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h2>This run</h2>
      <p>{toolUseText(use)}</p>
      {use?.last !== undefined && <p className="note">last: {firstLine(use.last.text)}</p>}
      <h2>JSON Schema, as offered</h2>
      <pre className="wire">{JSON.stringify(tool.inputSchema, null, 2)}</pre>
    </details>
  );
}
