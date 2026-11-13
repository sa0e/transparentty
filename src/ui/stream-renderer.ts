import type { StreamEvent } from "../core/stream-event.ts";
import {
  formatToolCall,
  formatUnrecognizedBlock,
  formatUnrecognizedEvents,
} from "./reply-notes.ts";
import { createLineWriter } from "./text.ts";

export type StreamRenderer = {
  /** Shows what one event adds to the reply, at once. */
  render(event: StreamEvent): void;
  /**
   * Call once when the stream is over, however it ended. Closes a line left
   * open and prints the notes that were held back so as not to interrupt text.
   */
  end(): void;
};

export type StreamRendererOutput = {
  /** Receives the answer and nothing else, so it can be piped. */
  answer: (text: string) => void;
  /** Receives everything that is part of the reply but not of the answer. */
  notes: (text: string) => void;
};

/**
 * Prints a reply while it arrives. Text comes in pieces cut anywhere, even
 * inside a word, so each piece is written as it is and line structure is
 * tracked across pieces.
 *
 * Not shown as it arrives: provider metadata (a thinking block's signature),
 * a tool call's input, which is shown in one line once the call has ended,
 * and the stop reason and token counts, which the caller prints from the
 * finished reply.
 */
export function createStreamRenderer(output: StreamRendererOutput): StreamRenderer {
  const answer = createLineWriter(output.answer);
  const notes = createLineWriter(output.notes);
  /** Thinking blocks that are open, and whether any of their text has been shown. */
  const thinkingShown = new Map<number, boolean>();
  /** How many events of each unrecognized type have arrived. */
  const unrecognized = new Map<string, number>();
  /** Calls that are open, with their name and the input so far. */
  const calls = new Map<number, { readonly name: string; input: string }>();

  function showThinking(index: number, text: string): void {
    const shown = thinkingShown.get(index) ?? false;
    // Whitespace before the first word would only push the summary away from its header.
    const piece = shown ? text : text.trimStart();
    if (piece === "") return;

    if (!shown) {
      notes.write("[thinking]\n");
      thinkingShown.set(index, true);
    }
    notes.writeIndented(piece);
  }

  return {
    render(event) {
      switch (event.type) {
        case "block_start": {
          const { block } = event;
          if (block.type === "text") {
            answer.write(block.text);
          } else if (block.type === "thinking") {
            thinkingShown.set(event.index, false);
            showThinking(event.index, block.text);
          } else if (block.type === "tool_call") {
            calls.set(event.index, { name: block.name, input: block.input });
          } else {
            notes.write(formatUnrecognizedBlock(block.providerType));
          }
          return;
        }
        case "text_delta":
          answer.write(event.text);
          return;
        case "thinking_delta":
          showThinking(event.index, event.text);
          return;
        case "tool_input_delta": {
          const call = calls.get(event.index);
          if (call !== undefined) call.input += event.text;
          return;
        }
        case "block_stop": {
          answer.endLine();
          const shown = thinkingShown.get(event.index);
          if (shown === true) notes.endBlock();
          if (shown === false) notes.write("[thinking] not returned by the provider\n");
          thinkingShown.delete(event.index);
          const call = calls.get(event.index);
          if (call !== undefined) notes.write(formatToolCall(call.name, call.input));
          calls.delete(event.index);
          return;
        }
        case "unrecognized":
          unrecognized.set(event.providerType, (unrecognized.get(event.providerType) ?? 0) + 1);
          return;
        case "message_start":
        case "block_metadata":
        case "message_delta":
        case "message_end":
          return; // nothing to show as it arrives
      }
    },

    end() {
      answer.endLine();
      notes.endLine();
      for (const [providerType, count] of unrecognized) {
        notes.write(formatUnrecognizedEvents(providerType, count));
      }
      unrecognized.clear();
    },
  };
}
