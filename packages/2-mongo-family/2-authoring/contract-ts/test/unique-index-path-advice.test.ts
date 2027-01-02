import { describe, expect, it } from 'vitest';
import { defineContract, field, index, model, valueObject } from '../src/contract-builder';
import { mongoFamilyPack, mongoTargetPack, type } from './mongo-test-packs';

interface Shape {
  readonly optional?: true;
  readonly list?: 'required elements' | 'nullable elements';
  /** An embedded document's fields. A shape without them is a text. */
  readonly fields?: Readonly<Record<string, Shape>>;
}

const SHOP: Readonly<Record<string, Shape>> = {
  label: {},
  note: { optional: true },
  tags: { list: 'required elements' },
  marks: { list: 'nullable elements' },
  address: {
    fields: { city: {}, street: { optional: true }, marks: { list: 'nullable elements' } },
  },
  second: { optional: true, fields: { city: {}, street: { optional: true } } },
  items: {
    list: 'required elements',
    fields: {
      sku: {},
      note: { optional: true },
      remark: { optional: true },
      labels: { list: 'required elements' },
      detail: { optional: true, fields: { code: {}, note: { optional: true } } },
      parts: { list: 'required elements', fields: { code: {}, note: { optional: true } } },
    },
  },
  loose: { list: 'nullable elements', fields: { sku: {}, note: { optional: true } } },
};

interface Advice {
  readonly required: ReadonlySet<string>;
  readonly options: {
    readonly sparse?: true;
    readonly partialFilterExpression?: Readonly<Record<string, { readonly $gte: string }>>;
  };
}

const NOTHING: Advice = { required: new Set(), options: {} };

/** The fields after the user has made `required` required, each part written as the advice writes it. */
function requiring(
  fields: Readonly<Record<string, Shape>>,
  required: Advice['required'],
  parent = '',
): Readonly<Record<string, Shape>> {
  return Object.fromEntries(
    Object.entries(fields).map(([name, shape]) => {
      const path = `${parent}${name}`;
      const { optional, list, fields: inner } = shape;
      return [
        name,
        {
          ...(optional && !required.has(`"${path}"`) ? { optional } : {}),
          ...(list === undefined
            ? {}
            : {
                list: required.has(`the elements of "${path}"`) ? 'required elements' : list,
              }),
          ...(inner === undefined ? {} : { fields: requiring(inner, required, `${path}.`) }),
        },
      ];
    }),
  );
}

type AnyValueObject = ReturnType<typeof valueObject>;

function contractFieldsOf(
  fields: Readonly<Record<string, Shape>>,
  valueObjects: Record<string, AnyValueObject>,
  parent = '',
) {
  return Object.fromEntries(
    Object.entries(fields).map(([name, { optional, list, fields: inner }]) => {
      const typeName = `Type_${parent}${name}`;
      if (inner !== undefined) {
        valueObjects[typeName] = valueObject(typeName, {
          fields: contractFieldsOf(inner, valueObjects, `${parent}${name}_`),
        });
      }
      const base = inner === undefined ? field.scalar(type.String()) : field.valueObject(typeName);
      if (list === 'nullable elements') return [name, base.many({ elementsNullable: true })];
      if (list === 'required elements') return [name, base.many()];
      return [name, optional ? base.optional() : base];
    }),
  );
}

function define(paths: readonly string[], onVariant: boolean, { required, options }: Advice) {
  const valueObjects: Record<string, AnyValueObject> = {};
  const fields = contractFieldsOf(requiring(SHOP, required), valueObjects);
  const indexes = [
    index(Object.fromEntries(paths.map((path) => [path, 1 as const])), {
      unique: true,
      ...options,
    }),
  ];
  const _id = field.scalar(type.ObjectId());
  const kind = field.scalar(type.String());
  const Shop = model('Shop', {
    collection: 'shops',
    fields: onVariant ? { _id, kind } : { _id, kind, ...fields },
    ...(onVariant
      ? { discriminator: { field: 'kind', variants: { Kiosk: { value: 'kiosk' } } } }
      : { indexes }),
  });
  const Kiosk = model('Kiosk', { base: Shop, fields, indexes });
  return defineContract({
    family: mongoFamilyPack,
    target: mongoTargetPack,
    models: onVariant ? { Shop, Kiosk } : { Shop },
    valueObjects,
  });
}

/** The label of the next action in the refusal, or undefined if the index is accepted. */
function adviceFor(paths: readonly string[], onVariant: boolean, followed: Advice) {
  try {
    define(paths, onVariant, followed);
    return undefined;
  } catch (error) {
    const { meta, nextActions } = error as {
      meta?: { reason: string };
      nextActions?: readonly { label: string }[];
    };
    if (meta?.reason !== 'unique-path-may-lack-value') throw error;
    return nextActions?.[0]?.label;
  }
}

function follow(advice: string): Advice {
  const required = /^Make (.+) required,/.exec(advice)?.[1]?.split(' and ') ?? [];
  const filter = /partialFilterExpression: (\{.*\})$/.exec(advice)?.[1];
  const sparse = advice.endsWith('sparse: true');
  if (!sparse && filter === undefined) throw new Error(`gives no option: ${advice}`);
  return {
    required: new Set(required),
    options:
      filter === undefined ? { sparse: true } : { partialFilterExpression: JSON.parse(filter) },
  };
}

type Value = undefined | null | string | readonly Value[] | { readonly [field: string]: Value };

/** Every value the shape allows, with at most two elements in a list, and only the fields the paths name. */
function valuesOf(shape: Shape, paths: readonly (readonly string[])[]): readonly Value[] {
  const { optional, list, fields } = shape;
  const one: readonly Value[] = fields === undefined ? ['a'] : documentsOf(fields, paths);
  const elements = list === 'nullable elements' ? [...one, null] : one;
  const present: readonly Value[] =
    list === undefined
      ? one
      : [
          [],
          ...elements.map((element) => [element]),
          ...elements.flatMap((first) => elements.map((second) => [first, second])),
        ];
  return optional ? [...present, null, undefined] : present;
}

function documentsOf(
  fields: Readonly<Record<string, Shape>>,
  paths: readonly (readonly string[])[],
): readonly { readonly [field: string]: Value }[] {
  let documents: readonly { readonly [field: string]: Value }[] = [{}];
  for (const name of new Set(paths.flatMap(([first]) => (first === undefined ? [] : [first])))) {
    const shape = fields[name];
    if (shape === undefined) throw new Error(`no field ${name}`);
    const rest = paths.filter(([first]) => first === name).map((path) => path.slice(1));
    const values = valuesOf(shape, rest);
    documents = documents.flatMap((document) =>
      values.map((value) => ({ ...document, [name]: value })),
    );
  }
  return documents;
}

/** What MongoDB finds at a path: each text, `null` for a stored null or an empty list, and `missing`. Recorded in `projects/mongo-prisma6-reader/server-probe/nested-indexes`. */
function foundAt(
  value: Value,
  [name, ...rest]: readonly string[],
): readonly ('text' | 'null' | 'missing')[] {
  if (Array.isArray(value)) {
    if (value.length === 0) return [name === undefined ? 'null' : 'missing'];
    return value.flatMap((element) => foundAt(element, name === undefined ? [] : [name, ...rest]));
  }
  if (name === undefined) {
    return [value === undefined ? 'missing' : value === null ? 'null' : 'text'];
  }
  return typeof value === 'object' && value !== null
    ? foundAt((value as { readonly [field: string]: Value })[name], rest)
    : ['missing'];
}

/** The documents the schema allows that the index holds with a null, so that a second such document conflicts. */
function conflictingDocuments(paths: readonly string[], { required, options }: Advice) {
  const split = paths.map((path) => path.split('.'));
  return documentsOf(requiring(SHOP, required), split).filter((document) => {
    const found = split.map((path) => foundAt(document, path));
    const filtered = Object.keys(options.partialFilterExpression ?? {});
    if (filtered.some((path) => !foundAt(document, path.split('.')).includes('text'))) return false;
    if (options.sparse && found.every((values) => values.every((value) => value === 'missing'))) {
      return false;
    }
    const skipsMissing = options.sparse && paths.length === 1;
    return found.some((values) =>
      values.some((value) => value === 'null' || (value === 'missing' && !skipsMissing)),
    );
  });
}

const PATHS = [
  ['address.street'],
  ['address.marks'],
  ['second.city'],
  ['second.street'],
  ['items.sku'],
  ['items.note'],
  ['items.labels'],
  ['items.detail.code'],
  ['items.detail.note'],
  ['items.parts.code'],
  ['items.parts.note'],
  ['loose.sku'],
  ['loose.note'],
  ['label', 'second.city'],
  ['note', 'second.city'],
  ['tags', 'second.city'],
  ['marks', 'second.city'],
  ['note', 'address.street'],
  ['note', 'items.sku'],
  ['note', 'items.note'],
  ['label', 'address.marks'],
  ['label', 'items.sku'],
  ['label', 'items.detail.note'],
  ['label', 'items.parts.code'],
  ['label', 'loose.note'],
  ['address.street', 'second.street'],
  ['second.city', 'items.note'],
  ['items.sku', 'items.note'],
  ['items.note', 'items.remark'],
  ['items.detail.code', 'items.detail.note'],
  ['items.note', 'items.detail.note'],
] as const;

const CASES = PATHS.flatMap((paths) =>
  [false, true].map((onVariant) => ({ paths, onVariant, where: onVariant ? 'variant' : 'model' })),
);

describe('the advice for a unique index on a path that may have no value', () => {
  it.each(CASES)('leaves no conflict on a $where for $paths', ({ paths, onVariant }) => {
    expect(conflictingDocuments(paths, NOTHING)).not.toEqual([]);
    const advice = adviceFor(paths, onVariant, NOTHING);
    if (advice === undefined) throw new Error('expected a refusal');

    if (advice === 'Remove the index') {
      const all = new Set(
        paths.flatMap((path) =>
          path
            .split('.')
            .map((_, end, parts) => parts.slice(0, end + 1).join('.'))
            .flatMap((part) => [`"${part}"`, `the elements of "${part}"`]),
        ),
      );
      const filter = Object.fromEntries(paths.map((path) => [path, { $gte: '' }]));
      const filtered = { required: all, options: { partialFilterExpression: filter } };
      expect(conflictingDocuments(paths, filtered)).not.toEqual([]);
      if (!onVariant) {
        const sparse = { required: all, options: { sparse: true } } as const;
        expect(conflictingDocuments(paths, sparse)).not.toEqual([]);
      }
      return;
    }

    const followed = follow(advice);
    expect(adviceFor(paths, onVariant, followed)).toBeUndefined();
    expect(conflictingDocuments(paths, followed)).toEqual([]);
    if (onVariant) expect(followed.options.sparse).toBeUndefined();
  });

  it.each([
    [
      ['label', 'items.detail.note'],
      false,
      'Make "items.detail" and "items.detail.note" required, and leave out documents with an empty list with partialFilterExpression: {"items.detail.note":{"$gte":""}}',
    ],
    [
      ['items.note', 'items.remark'],
      false,
      'Make "items.note" and "items.remark" required, and leave out documents with an empty list with partialFilterExpression: {"items.note":{"$gte":""},"items.remark":{"$gte":""}}',
    ],
    [
      ['loose.note'],
      true,
      'Make the elements of "loose" and "loose.note" required, and leave out documents with an empty list with partialFilterExpression: {"loose.note":{"$gte":""}}',
    ],
    [
      ['items.detail.note'],
      false,
      'Make "items.detail.note" required, and leave out documents with an empty list with sparse: true',
    ],
    [['label', 'items.parts.note'], false, 'Remove the index'],
  ] as const)('for %j (on a variant: %s) is: %s', (paths, onVariant, advice) => {
    expect(adviceFor(paths, onVariant, NOTHING)).toBe(advice);
  });
});
