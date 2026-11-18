/**
 * A schema builder for a tool's input (ADR-0023, decision 3). One definition
 * gives three things: the JSON Schema sent in the request, the check run on
 * the input the model sends back, and the TypeScript type of that input once
 * it has passed.
 *
 *     const timer = s.object({
 *       seconds: s.integer({ minimum: 1, maximum: 60, description: "How long to wait" }),
 *     });
 *     type TimerInput = Infer<typeof timer>; // { readonly seconds: number }
 *
 * Its kinds are those the clock, the timer and Milestone 6's tools are
 * expected to need, and no more. Each option is named after the JSON Schema
 * keyword it is sent as, and nothing can be asked for that the check does not
 * make, so what is sent never promises a check that is not made.
 *
 * The check takes the input as it arrived: it converts nothing, fills in no
 * default, and refuses a field the definition does not name. It reports every
 * problem at once, each naming its field, for the model to read and correct.
 */

/** A JSON Schema, as it is sent. */
export type JsonSchema = { readonly [keyword: string]: unknown };

/** What the check found: the value, now of its type, or every problem with it. */
export type Checked<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problems: readonly string[] };

/** One definition: the JSON Schema that is sent, and the check that makes it hold. */
export type Schema<T> = {
  readonly json: JsonSchema;
  /**
   * Checks a value that came from the model. `path` says where the value
   * sits, such as `edits[2].path`, so that a problem names it; empty means
   * the whole input.
   */
  readonly check: (value: unknown, path?: string) => Checked<T>;
};

/** A field of an object that the model may leave out. */
export type Optional<T> = Schema<T> & { readonly optional: true };

/** The type of the value a definition's check gives. */
export type Infer<S> = S extends Schema<infer T> ? T : never;

type Described = { readonly description?: string };
type Bounds = Described & { readonly minimum?: number; readonly maximum?: number };
type Counted = Described & { readonly minItems?: number; readonly maxItems?: number };
type Fields = { readonly [name: string]: Schema<unknown> };

/**
 * An object's type from its fields: a field wrapped in `optional` may be
 * absent, every other one is required. `Flat` only makes the result read as
 * one object type rather than an intersection of two.
 */
type ObjectOf<F extends Fields> = Flat<
  { readonly [K in keyof F as F[K] extends Optional<unknown> ? never : K]: Infer<F[K]> } & {
    readonly [K in keyof F as F[K] extends Optional<unknown> ? K : never]?: Infer<F[K]>;
  }
>;
type Flat<T> = { [K in keyof T]: T[K] };

function string(options: Described = {}): Schema<string> {
  return {
    json: { type: "string", ...descriptionOf(options) },
    check: (value, path = "") =>
      typeof value === "string"
        ? pass(value)
        : fail(path, `must be a string, and it is ${kindOf(value)}`),
  };
}

function integer(options: Bounds = {}): Schema<number> {
  const { minimum, maximum } = options;
  return {
    json: {
      type: "integer",
      ...(minimum === undefined ? {} : { minimum }),
      ...(maximum === undefined ? {} : { maximum }),
      ...descriptionOf(options),
    },
    check(value, path = "") {
      if (typeof value !== "number" || !Number.isInteger(value)) {
        return fail(path, `must be an integer, and it is ${kindOf(value)}`);
      }
      if (minimum !== undefined && value < minimum) {
        return fail(path, `must be at least ${minimum}, and it is ${value}`);
      }
      if (maximum !== undefined && value > maximum) {
        return fail(path, `must be at most ${maximum}, and it is ${value}`);
      }
      return pass(value);
    },
  };
}

function boolean(options: Described = {}): Schema<boolean> {
  return {
    json: { type: "boolean", ...descriptionOf(options) },
    check: (value, path = "") =>
      typeof value === "boolean"
        ? pass(value)
        : fail(path, `must be a boolean, and it is ${kindOf(value)}`),
  };
}

/** One of a fixed list of words. Offered as `s.enum`; `enum` cannot name a function. */
function oneOf<const W extends readonly [string, ...string[]]>(
  words: W,
  options: Described = {},
): Schema<W[number]> {
  const known: readonly string[] = words;
  const listed = words.map((word) => JSON.stringify(word)).join(", ");
  return {
    json: { type: "string", enum: [...words], ...descriptionOf(options) },
    check(value, path = "") {
      if (typeof value === "string" && known.includes(value)) return pass(value as W[number]);
      const given = typeof value === "string" ? shortQuote(value) : kindOf(value);
      return fail(path, `must be one of ${listed}, and it is ${given}`);
    },
  };
}

function array<T>(items: Schema<T>, options: Counted = {}): Schema<readonly T[]> {
  const { minItems, maxItems } = options;
  return {
    json: {
      type: "array",
      items: items.json,
      ...(minItems === undefined ? {} : { minItems }),
      ...(maxItems === undefined ? {} : { maxItems }),
      ...descriptionOf(options),
    },
    check(value, path = "") {
      if (!Array.isArray(value)) return fail(path, `must be an array, and it is ${kindOf(value)}`);
      if (minItems !== undefined && value.length < minItems) {
        return fail(path, `must hold at least ${minItems} items, and it holds ${value.length}`);
      }
      if (maxItems !== undefined && value.length > maxItems) {
        return fail(path, `must hold at most ${maxItems} items, and it holds ${value.length}`);
      }
      const checked: T[] = [];
      const problems: string[] = [];
      value.forEach((item: unknown, index) => {
        const result = items.check(item, `${path}[${index}]`);
        if (result.ok) checked.push(result.value);
        else problems.push(...result.problems);
      });
      return problems.length === 0 ? pass(checked) : { ok: false, problems };
    },
  };
}

function object<F extends Fields>(fields: F, options: Described = {}): Schema<ObjectOf<F>> {
  const entries = Object.entries(fields);
  const required = entries.filter(([, field]) => !isOptional(field)).map(([name]) => name);
  return {
    json: {
      type: "object",
      properties: Object.fromEntries(entries.map(([name, field]) => [name, field.json])),
      ...(required.length === 0 ? {} : { required }),
      additionalProperties: false,
      ...descriptionOf(options),
    },
    check(value, path = "") {
      if (!isObject(value)) return fail(path, `must be an object, and it is ${kindOf(value)}`);
      const checked: { [name: string]: unknown } = {};
      const problems: string[] = [];
      for (const [name, field] of entries) {
        const at = path === "" ? name : `${path}.${name}`;
        if (!Object.hasOwn(value, name)) {
          if (!isOptional(field)) problems.push(`${labelOf(at)} is missing`);
          continue;
        }
        const result = field.check(value[name], at);
        if (result.ok) checked[name] = result.value;
        else problems.push(...result.problems);
      }
      for (const name of Object.keys(value)) {
        const at = path === "" ? name : `${path}.${name}`;
        if (!Object.hasOwn(fields, name))
          problems.push(`${labelOf(at)} is not a field of this input`);
      }
      // Every field was checked against its own definition, which is what ObjectOf<F> says.
      return problems.length === 0 ? pass(checked as ObjectOf<F>) : { ok: false, problems };
    },
  };
}

function optional<T>(schema: Schema<T>): Optional<T> {
  return { ...schema, optional: true };
}

/** The builder, used as `s.object({ … })`, the way zod is used as `z`. */
export const s = { string, integer, boolean, enum: oneOf, array, object, optional } as const;

function pass<T>(value: T): Checked<T> {
  return { ok: true, value };
}

function fail(path: string, problem: string): Checked<never> {
  return { ok: false, problems: [`${labelOf(path)} ${problem}`] };
}

function labelOf(path: string): string {
  return path === "" ? "the input" : JSON.stringify(path);
}

/**
 * What kind of value arrived, in the words of JSON Schema, which the model has
 * just read. A number or a boolean is short and shown as it is; text is not
 * copied into the problem, since it may be a whole file.
 */
function kindOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return typeof value === "object" ? "an object" : `a ${typeof value}`;
}

/** A word the model gave, quoted, and cut short if it is long. */
function shortQuote(text: string): string {
  return JSON.stringify(text.length > 40 ? `${text.slice(0, 40)}…` : text);
}

function descriptionOf({ description }: Described): JsonSchema {
  return description === undefined ? {} : { description };
}

function isOptional(field: Schema<unknown>): boolean {
  return "optional" in field && field.optional === true;
}

function isObject(value: unknown): value is { readonly [name: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
