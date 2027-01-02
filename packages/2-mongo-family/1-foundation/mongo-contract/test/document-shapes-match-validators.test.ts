import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { MongoDocumentFields, MongoDocumentShape } from '../src/collection-document-shapes';
import { validatorDocumentShapesOf } from '../src/validator-shapes';

interface StoredCollection {
  readonly documentShapes?: readonly MongoDocumentShape[];
  readonly validator?: { readonly jsonSchema: Record<string, unknown> };
}

const root = fileURLToPath(new URL('../../../../../', import.meta.url));

/** The same places are inputs of this package's test in its `turbo.json`, so that a changed contract runs it again. */
const places = [
  'examples/*/src/**/contract.json',
  'examples/*/migrations/snapshots/*/contract.json',
  'test/integration/test/**/*contract.json',
];

const collections = globSync(places, { cwd: root }).flatMap((path) => {
  const contract = JSON.parse(readFileSync(`${root}${path}`, 'utf8'));
  if (contract?.targetFamily !== 'mongo') return [];
  return Object.values<{ entries?: { collection?: Record<string, StoredCollection> } }>(
    contract.storage?.namespaces ?? {},
  ).flatMap(({ entries }) =>
    Object.entries(entries?.collection ?? {}).flatMap(([name, { documentShapes, validator }]) =>
      documentShapes === undefined || validator === undefined
        ? []
        : [{ name: `${name} in ${path}`, documentShapes, schema: validator.jsonSchema }],
    ),
  );
});

type Properties = Readonly<Record<string, unknown>>;

/** The names a validator gives an embedded model, which it describes in place, beside `null`, or as the items of a list. */
function embeddedProperties(schema: unknown): Properties {
  const { items, oneOf, properties } = schema as {
    items?: unknown;
    oneOf?: readonly unknown[];
    properties?: Properties;
  };
  const inner = items ?? oneOf?.[1];
  return inner === undefined ? (properties ?? {}) : embeddedProperties(inner);
}

/** All field names, once from `documentShapes` (`listed`) and once from the validator (`validated`). A field of an embedded model is written as a path, such as `author.name`. */
function namesOf(
  fields: MongoDocumentFields,
  properties: Properties,
): { readonly listed: readonly string[]; readonly validated: readonly string[] } {
  const nested = Object.entries(fields).flatMap(([name, { type }]) => {
    if (type.kind !== 'document') return [];
    const { listed, validated } = namesOf(type.fields, embeddedProperties(properties[name]));
    const placed = (names: readonly string[]) => names.map((each) => `${name}.${each}`);
    return [{ listed: placed(listed), validated: placed(validated) }];
  });
  return {
    listed: [...Object.keys(fields), ...nested.flatMap(({ listed }) => listed)].sort(),
    validated: [...Object.keys(properties), ...nested.flatMap(({ validated }) => validated)].sort(),
  };
}

const keyOf = (fields: object) => Object.keys(fields).sort().join(', ');

describe('documentShapes and the validator of a collection', () => {
  it('are both in contracts of the repository', () => {
    expect(collections.length).toBeGreaterThan(10);
  });

  it.each(collections)(
    'name the same fields, root model by root model: $name',
    ({ documentShapes, schema }) => {
      const branches = validatorDocumentShapesOf(schema);
      expect(new Set(branches.map(({ rootIndex }) => rootIndex)).size).toBe(documentShapes.length);

      documentShapes.forEach(({ fields, variants = {} }, index) => {
        const listed = new Map(
          (Object.keys(variants).length === 0
            ? [fields]
            : Object.values(variants).map((variant) => ({ ...fields, ...variant.fields }))
          ).map((each) => [keyOf(each), each] as const),
        );
        const validated = new Map(
          branches
            .filter(({ rootIndex }) => rootIndex === index)
            .map(({ properties }) => [keyOf(properties), properties] as const),
        );

        expect([...listed.keys()].sort()).toEqual([...validated.keys()].sort());
        for (const [key, each] of listed) {
          const names = namesOf(each, validated.get(key) ?? {});
          expect(names.listed).toEqual(names.validated);
        }
      });
    },
  );
});
