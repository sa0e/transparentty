import type { AgentEvent } from "../core/agent-event.ts";
import type { StreamEvent } from "../core/stream-event.ts";
import {
  formatCancelled,
  formatCancelRequest,
  formatFailure,
  formatRetry,
  formatStopReason,
  formatUsage,
} from "./reply-notes.ts";
import {
  formatClientPrompt,
  formatContextEdit,
  formatRefusal,
  formatServerStarted,
} from "./server-notes.ts";
import { createStreamRenderer } from "./stream-renderer.ts";
import { createWirePrinter } from "./wire-printer.ts";

export type TerminalViewOptions = {
  /** Receives the answer and nothing else, so it can be piped. */
  answer: (text: string) => void;
  /** Receives everything else: thinking, notes, the wire, failures. */
  notes: (text: string) => void;
  /** Whether raw HTTP traffic is printed as it happens. */
  showWire: boolean;
};

/**
 * The plain terminal interface: everything it prints, it prints from events
 * of the log. Subscribe the returned function to an `EventLog`.
 *
 * With the wire shown, the raw stream is already printing as it arrives, so
 * the rendered reply waits for the reply's end instead of landing between two
 * chunks.
 */
export function createTerminalView(options: TerminalViewOptions): (event: AgentEvent) => void {
  const { answer, notes, showWire } = options;
  const printWire = createWirePrinter(notes);
  let renderer = createStreamRenderer({ answer, notes });
  const held: StreamEvent[] = [];
  /** Whether a client asked for the reply to be stopped, and that has not been said yet. */
  let clientAskedToStop = false;

  /**
   * Shows what was held back, closes the reply, and gets ready for the next
   * one. A client's request to stop is said here and not when it arrives,
   * which is in the middle of a line of the reply.
   */
  function endReply(): void {
    for (const event of held.splice(0)) renderer.render(event);
    renderer.end();
    renderer = createStreamRenderer({ answer, notes });
    if (clientAskedToStop) notes(formatCancelRequest());
    clientAskedToStop = false;
  }

  return (event) => {
    switch (event.kind) {
      case "wire_request_sent":
      case "wire_response_started":
      case "wire_response_chunk":
      case "wire_response_ended":
      case "wire_request_failed":
        if (showWire) printWire(event);
        return;
      case "conversation_started":
        // With one conversation there is nothing to tell them apart by.
        return;
      case "model_call_started":
      case "context_selected":
      case "context_sent":
        // The terminal shows a request as it was sent (`--wire`), not how it was put together.
        return;
      case "reply":
        if (showWire) held.push(event.event);
        else renderer.render(event.event);
        return;
      case "reply_completed":
        endReply();
        if (event.stopReason !== "end_turn") notes(formatStopReason(event.stopReason));
        notes(formatUsage(event.usage));
        return;
      case "reply_failed":
        endReply();
        notes(formatFailure(event.error));
        return;
      case "retry_scheduled":
        notes(formatRetry(event));
        return;
      case "cancel_requested":
        // An interrupt was typed into this terminal; a client's request was not.
        clientAskedToStop = event.source === "client";
        return;
      case "reply_cancelled":
        endReply();
        notes(formatCancelled());
        return;
      case "prompt_submitted":
        // A prompt from the command line is already on the user's screen.
        if (event.source === "client") notes(formatClientPrompt(event.text));
        return;
      case "context_item_removed":
      case "context_item_restored":
        notes(formatContextEdit(event));
        return;
      case "server_started":
        notes(formatServerStarted(event.host, event.port));
        return;
      case "server_request_refused":
        notes(formatRefusal(event));
        return;
      default:
        // A kind added to `AgentEvent` without a case here fails the typecheck.
        event satisfies never;
    }
  };
}
