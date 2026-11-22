/**
 * The models the Gemini provider offers (ADR-0052, decision 7): those of
 * Google's list that are also in the adapter's table, which says the levels
 * of thinking each takes. Google's list names 49 models that generate
 * content, speech, image and music models among them, and says whether a
 * model thinks but not which levels it takes; a level it does not take is
 * refused (`docs/research/2026-11-21-gemini-probe.md`).
 */

import type { Effort } from "../../core/effort.ts";
import type { ListedModel } from "../../core/provider.ts";
import { isRecord } from "../json.ts";

/**
 * The table, from Google's docs on thinking of 2026-11-21, in the order the
 * picker offers them. The first is a session's model when none is chosen:
 * 3.8 Flash, the one the probe asked. Google's `minimal` has no match among
 * our efforts, and our `max` none among Google's levels. A model Google adds
 * is offered once it is added here.
 */
export const GEMINI_MODELS: ReadonlyArray<readonly [id: string, levels: readonly Effort[]]> = [
  ["gemini-3.8-flash", ["low", "medium", "high"]],
  ["gemini-4-neon", ["low", "medium", "high", "xhigh"]],
  ["gemini-4-hydrogen", ["low", "medium", "high", "xhigh"]],
  ["gemini-4-carbon", ["low", "medium", "high"]],
  ["gemini-4-argon", ["low", "medium", "high"]],
  ["gemini-3.6-flash", ["low", "medium", "high"]],
  ["gemini-3.5-flash-lite", ["low", "medium", "high"]],
  ["gemini-3.1-pro-preview", ["low", "medium", "high"]],
  ["gemini-3.1-flash-lite", ["low", "medium", "high"]],
  ["gemini-3-pro-preview", ["low", "high"]],
  ["gemini-3-flash-preview", ["low", "medium", "high"]],
];

/** An answer to `GET /models` that is not a list of models. */
export class MalformedListError extends Error {
  override readonly name = "MalformedListError";
}

/**
 * The answer to `GET /models`, `{"models": [{"name": "models/…", …}]}`,
 * narrowed to the table, in its order, each with its levels. A model's id is
 * its name without `models/`; its `displayName` is kept when it is not the
 * id; `thinking` says whether it reasons; `inputTokenLimit` is its window and
 * `outputTokenLimit` the most a reply may hold. A count that is not a whole
 * number above nought is left out. What was left out of the list stays in the
 * log, as the exchange's body.
 *
 * @throws {MalformedListError} if the answer is not a list of models with names.
 */
export function readModelList(body: unknown): readonly ListedModel[] {
  const { models } = isRecord(body) ? body : {};
  if (!Array.isArray(models))
    throw new MalformedListError('A list of models has no "models" array');
  const listed = new Map(
    models.map((entry: unknown, index): [string, ListedModel] => {
      const { name, displayName, thinking, inputTokenLimit, outputTokenLimit } = isRecord(entry)
        ? entry
        : {};
      if (typeof name !== "string") {
        throw new MalformedListError(`models[${index}] is a model without a "name"`);
      }
      const id = name.replace(/^models\//, "");
      const inputLimit = positiveCount(inputTokenLimit);
      const outputLimit = positiveCount(outputTokenLimit);
      return [
        id,
        {
          id,
          ...(typeof displayName !== "string" || displayName === id ? {} : { name: displayName }),
          ...(typeof thinking === "boolean" ? { reasons: thinking } : {}),
          ...(inputLimit === undefined ? {} : { inputLimit }),
          ...(outputLimit === undefined ? {} : { outputLimit }),
        },
      ];
    }),
  );
  return GEMINI_MODELS.flatMap(([id, efforts]) => {
    const model = listed.get(id);
    return model === undefined ? [] : [{ ...model, efforts }];
  });
}

function positiveCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}
