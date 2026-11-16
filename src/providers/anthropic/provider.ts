import type { CallOptions, ListedModel, ModelRequest, Provider } from "../../core/provider.ts";
import type { StreamEvent } from "../../core/stream-event.ts";
import type { AnthropicClient } from "./client.ts";
import { type AnthropicSettings, toMessagesRequest } from "./wire.ts";

/**
 * Anthropic's Messages API behind the core's `Provider` port: a request in
 * the harness's terms goes in, and the client's stream of events comes out.
 */
export class AnthropicProvider implements Provider {
  readonly name = "anthropic";
  /**
   * A thinking block's signature ties it to the conversation it was written
   * in, and the API refuses one whose earlier conversation has changed.
   */
  readonly reasoning = "while_unchanged";
  /** Anthropic keeps a request's start when asked, by markers (ADR-0031). */
  readonly cacheMarkers = true;
  readonly settings: AnthropicSettings;
  readonly #client: AnthropicClient;

  constructor(client: AnthropicClient, settings: AnthropicSettings) {
    this.#client = client;
    this.settings = settings;
  }

  /**
   * @throws {UnsendableRequestError} from the iteration, before anything is sent, if the request
   *   holds something that cannot be put on the wire. Otherwise whatever the client throws.
   */
  async *stream(request: ModelRequest, options?: CallOptions): AsyncGenerator<StreamEvent> {
    yield* this.#client.streamMessage(toMessagesRequest(request, this.settings), options);
  }

  listModels(options?: CallOptions): Promise<readonly ListedModel[]> {
    return this.#client.listModels(options);
  }
}
