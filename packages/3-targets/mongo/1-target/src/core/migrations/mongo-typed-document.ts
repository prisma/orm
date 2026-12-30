import type { TypedStoredValue } from '@internal/mongo-contract';

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** How many objects and lists deep a document is read. Each level doubles the expression the server gets. */
const DEEPEST = 6;

function wholeDepth(schema: unknown, from = 0): number {
  if (!isRecord(schema)) return from;
  const { properties, items, oneOf, anyOf } = schema;
  return Math.max(
    isRecord(properties) ? from + 1 : from,
    ...(isRecord(properties) ? Object.values(properties) : []).map((each) =>
      wholeDepth(each, from + 1),
    ),
    ...(items === undefined ? [] : [wholeDepth(items, from + 1)]),
    ...[oneOf, anyOf]
      .flatMap((branches) => (Array.isArray(branches) ? branches : []))
      .map((branch) => wholeDepth(branch, from)),
  );
}

/** How many objects and lists deep a validator's `$jsonSchema` describes a document, at most `DEEPEST`. */
export function schemaDepth(schema: unknown): number {
  return Math.min(DEEPEST, wholeDepth(schema));
}

/** Whether a document is read as deep as the validator's `$jsonSchema` describes it. */
export function isReadWhole(schema: unknown): boolean {
  return wholeDepth(schema) <= DEEPEST;
}

/**
 * An aggregation expression for `input` as `[type, value]`. In place of its value, an object has its
 * fields as `[name, [type, value]]` and a list its elements as `[type, value]`, down to `depth`. The
 * driver reads every number type as a JavaScript number, so only the server can say the type.
 */
export function typedValueExpression(input: string, depth: number): unknown {
  const type = { $type: input };
  if (depth === 0) return [type, input];
  const field = `field${depth}`;
  const element = `element${depth}`;
  const fields = {
    $map: {
      input: { $objectToArray: input },
      as: field,
      in: [`$$${field}.k`, typedValueExpression(`$$${field}.v`, depth - 1)],
    },
  };
  const elements = {
    $map: { input, as: element, in: typedValueExpression(`$$${element}`, depth - 1) },
  };
  return {
    $cond: [
      { $eq: [type, 'object'] },
      [type, fields],
      { $cond: [{ $eq: [type, 'array'] }, [type, elements], [type, input]] },
    ],
  };
}

/** The value `typedValueExpression` gives for the same `depth`. */
export function typedValueFrom(typed: unknown, depth: number): TypedStoredValue | undefined {
  if (!Array.isArray(typed)) return undefined;
  const [type, value]: readonly unknown[] = typed;
  if (typeof type !== 'string') return undefined;
  if (depth === 0 || !Array.isArray(value)) return { type, value };
  if (type === 'object') {
    return {
      type,
      fields: new Map(
        value.flatMap((entry): [string, TypedStoredValue][] => {
          if (!Array.isArray(entry) || typeof entry[0] !== 'string') return [];
          const field = typedValueFrom(entry[1], depth - 1);
          return field === undefined ? [] : [[entry[0], field]];
        }),
      ),
    };
  }
  return { type, elements: value.flatMap((entry) => typedValueFrom(entry, depth - 1) ?? []) };
}
