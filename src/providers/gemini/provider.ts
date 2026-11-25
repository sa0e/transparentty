import type { CallOptions, ListedModel, ModelRequest, Provider } from "../../core/provider.ts";
import type { StreamEvent } from "../../core/stream-event.ts";
import type { GeminiClient } from "./client.ts";
import { GEMINI_PRICES } from "./prices.ts";
import { toInteractionsRequest } from "./wire.ts";

/**
 * Google's Gemini API, through its Interactions API, behind the core's
 * `Provider` port (ADR-0052). Every request sends the whole conversation and
 * stores nothing on Google's side.
 */
export class GeminiProvider implements Provider {
  readonly name = "gemini";
  readonly prices = GEMINI_PRICES;
  /**
   * Every thought goes back as it came, with its signature: Google's docs ask
   * for it, and the probe of 2026-11-21 saw one taken after an earlier
   * message changed (ADR-0052, decision 5).
   */
  readonly reasoning = "always";
  /** It has no settings of its own yet. */
  readonly settings = {};
  readonly #client: GeminiClient;

  constructor(client: GeminiClient) {
    this.#client = client;
  }

  /** @throws {UnsendableRequestError} from the iteration, before anything is sent, as `toInteractionsRequest` does. */
  async *stream(request: ModelRequest, options?: CallOptions): AsyncGenerator<StreamEvent> {
    yield* this.#client.streamInteraction(toInteractionsRequest(request), options);
  }

  listModels(options?: CallOptions): Promise<readonly ListedModel[]> {
    return this.#client.listModels(options);
  }
}
