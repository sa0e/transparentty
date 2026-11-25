import type { CallOptions, ListedModel, ModelRequest, Provider } from "../../core/provider.ts";
import type { StreamEvent } from "../../core/stream-event.ts";
import type { OpenAiCompatibleClient } from "./client.ts";
import { ENDPOINT_PRICES } from "./prices.ts";
import { toChatRequest } from "./wire.ts";

/**
 * An OpenAI-compatible Chat Completions endpoint behind the core's `Provider`
 * port (ADR-0022). The owner's is a server on their local network.
 */
export class OpenAiCompatibleProvider implements Provider {
  readonly name = "openai-compatible";
  readonly prices = ENDPOINT_PRICES;
  /**
   * Its earlier reasoning is never sent back: the server drops it before the
   * model sees it, measured on 2026-11-13.
   */
  readonly reasoning = "never";
  /** It has no settings of its own yet. */
  readonly settings = {};
  /**
   * The owner's server gives a model's window once it is loaded, fitted then
   * to what the machine's memory holds, so it is read again before each request.
   */
  readonly windowsChange = true;
  readonly #client: OpenAiCompatibleClient;

  constructor(client: OpenAiCompatibleClient) {
    this.#client = client;
  }

  async *stream(request: ModelRequest, options?: CallOptions): AsyncGenerator<StreamEvent> {
    yield* this.#client.streamChat(toChatRequest(request), options);
  }

  listModels(options?: CallOptions): Promise<readonly ListedModel[]> {
    return this.#client.listModels(options);
  }
}
