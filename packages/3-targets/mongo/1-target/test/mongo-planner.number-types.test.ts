import { deriveCollectionValidators, mongoModelsOf } from '@internal/mongo-contract';
import { describe, expect, it } from 'vitest';
import { mongoTargetDescriptor } from '../src/core/migrations/control-target';
import { mongoTypeLookupsOf } from '../src/core/migrations/mongo-type-lookups';
import {
  contract,
  type FieldTypeSpec,
  NS,
  plan,
  planned,
  refusal,
  schemaCollection,
} from './mongo-statement-fixtures';

const CODECS = {
  Int: 'mongo/int32@1',
  BigInt: 'mongo/int64@1',
  Float: 'mongo/double@1',
  Decimal: 'mongo/decimal128@1',
  String: 'mongo/string@1',
} as const;
type TypeName = keyof typeof CODECS;

const WRITTEN: Readonly<Record<TypeName, string>> = {
  Int: 'int',
  BigInt: 'long',
  Float: 'double',
  Decimal: 'decimal',
  String: 'string',
};

const OBJECT_ID: FieldTypeSpec = { codecId: 'mongo/objectId@1' };
const lookups = mongoTypeLookupsOf([mongoTargetDescriptor]);

function modelsOf(roots: Readonly<Record<string, Readonly<Record<string, TypeName>>>>) {
  return Object.fromEntries(
    Object.entries(roots).map(([model, fields]) => [
      model,
      {
        collection: 'items',
        fields: ['_id', ...Object.keys(fields)],
        types: {
          _id: OBJECT_ID,
          ...Object.fromEntries(
            Object.entries(fields).map(([field, type]) => [field, { codecId: CODECS[type] }]),
          ),
        },
      },
    ]),
  );
}

type Roots = Readonly<Record<string, Readonly<Record<string, TypeName>>>>;

/** The `$jsonSchema` that the contract derives for the collection of `roots`. */
function derivedSchema(roots: Roots): Record<string, unknown> {
  const built = contract('derive', modelsOf(roots), { items: {} });
  const validator = deriveCollectionValidators({
    models: mongoModelsOf(built.domain, NS),
    lookups,
    storage: built.storage,
    valueSets: {},
    controlPolicies: { defaultControlPolicy: undefined, collections: {} },
  })['items'];
  if (validator === undefined) throw new Error('no validator derived');
  return { ...validator.jsonSchema };
}

/** The validator that 8.0.1 derived: each scalar accepts only the type that Prisma writes. */
function releasedSchema(roots: Roots): Record<string, unknown> {
  return JSON.parse(JSON.stringify(derivedSchema(roots)), (_key, value) =>
    Array.isArray(value?.anyOf) && value.properties === undefined && value.bsonType !== 'object'
      ? { bsonType: value.anyOf[0].bsonType }
      : value,
  );
}

function planOf(
  before: Roots,
  after: Roots,
  savedContract: boolean,
  schemaOf: (roots: Roots) => Record<string, unknown> = derivedSchema,
) {
  const live = { jsonSchema: schemaOf(before) };
  return plan({
    from: savedContract ? contract('from', modelsOf(before), { items: live }) : null,
    to: contract('to', modelsOf(after), { items: { jsonSchema: derivedSchema(after) } }),
    schema: [schemaCollection('items', live)],
  });
}

const one = (type: TypeName): Roots => ({ Item: { value: type } });
const NUMBERS: readonly TypeName[] = ['Int', 'BigInt', 'Float'];

describe.each([true, false])('a number field, with the saved contract: %s', (saved) => {
  it.each(NUMBERS)('plans one validator update when %s gets its wider validator', (type) => {
    const result = planned(planOf(one(type), one(type), saved, releasedSchema));
    expect(result).toMatchObject({
      labels: ['Update validator on items (changed: value)'],
      dataLoss: [],
    });
  });

  it.each(
    (Object.keys(CODECS) as TypeName[]).flatMap((from) =>
      (Object.keys(CODECS) as TypeName[])
        .filter((to) => to !== from)
        .map((to) => [from, to] as const),
    ),
  )('notices %s changed to %s as it does from the validator of 8.0.1', (from, to) => {
    const wide = planned(planOf(one(from), one(to), saved));
    const released = planned(planOf(one(from), one(to), saved, releasedSchema));
    expect(wide).toEqual(released);
    expect(wide.labels).toEqual([
      `Cast field value in collection items from ${WRITTEN[from]} to ${WRITTEN[to]}`,
      'Update validator on items (changed: value)',
    ]);
  });

  it.each([
    ['Int', 'Float'],
    ['Int', 'BigInt'],
    ['BigInt', 'Float'],
  ] as const)('refuses two root models that exchange %s and %s', (a, b) => {
    const before: Roots = { A: { value: a }, B: { value: b } };
    const after: Roots = { A: { value: b }, B: { value: a } };
    const wide = refusal(planOf(before, after, saved));
    expect(wide).toEqual(refusal(planOf(before, after, saved, releasedSchema)));
    expect(wide.map(({ summary }) => summary)).toEqual(
      saved
        ? [
            'Cannot cast field "value" of model "A" in collection "items": model "B" stores it in the same collection',
            'Cannot cast field "value" of model "B" in collection "items": model "A" stores it in the same collection',
          ]
        : Array(2).fill(
            'Cannot cast field "value" in collection "items": the collection stores several root models',
          ),
    );
  });

  it('plans one validator update for three root models of which two are equal', () => {
    const roots: Roots = { A: { value: 'Int' }, B: { value: 'Int' }, C: { value: 'Float' } };
    expect(planned(planOf(roots, roots, saved, releasedSchema))).toMatchObject({
      labels: ['Update validator on items (changed: value)'],
      dataLoss: [],
    });
  });

  it.each([
    ['its equal keeps its type', { A: 'Int', B: 'Float', C: 'Float' }],
    ['the third takes its type', { A: 'Int', B: 'Float', C: 'Int' }],
  ] as const)('refuses a change of one of two equal root models when %s', (_case, types) => {
    const before: Roots = { A: { value: 'Int' }, B: { value: 'Int' }, C: { value: 'Float' } };
    const after: Roots = Object.fromEntries(
      Object.entries(types).map(([model, value]) => [model, { value }]),
    );
    const wide = refusal(planOf(before, after, saved));
    expect(wide).toEqual(refusal(planOf(before, after, saved, releasedSchema)));
    expect(wide[0]?.summary).toMatch(/^Cannot cast field "value" /);
  });

  it('plans nothing for a rename that keeps the order of the models', () => {
    const before: Roots = { A: { value: 'Int' }, C: { value: 'Float' } };
    const after: Roots = { B: { value: 'Int' }, C: { value: 'Float' } };
    expect(planned(planOf(before, after, saved))).toMatchObject({ labels: [], dataLoss: [] });
  });
});

describe('a rename that changes the order of two root models with different number types', () => {
  const before: Roots = { A: { value: 'Int' }, B: { value: 'Float' } };
  const after: Roots = { B: { value: 'Float' }, C: { value: 'Int' } };

  it('is refused without the saved contract, because it looks like an exchange', () => {
    const wide = refusal(planOf(before, after, false));
    expect(wide).toEqual(refusal(planOf(before, after, false, releasedSchema)));
    expect(wide.map(({ summary }) => summary)).toEqual(
      Array(2).fill(
        'Cannot cast field "value" in collection "items": the collection stores several root models',
      ),
    );
  });

  it('only updates the validator with the saved contract', () => {
    expect(planned(planOf(before, after, true))).toMatchObject({
      labels: ['Update validator on items'],
      dataLoss: [],
    });
  });
});

describe('a validator that somebody wrote by hand, without the saved contract', () => {
  function planFrom(handWritten: Record<string, unknown>, type: TypeName, nullable: boolean) {
    const models = {
      Item: {
        collection: 'items',
        fields: ['_id', 'value'],
        types: { _id: OBJECT_ID, value: { codecId: CODECS[type], nullable } },
      },
    };
    const derive = contract('derive', models, { items: {} });
    const validator = deriveCollectionValidators({
      models: mongoModelsOf(derive.domain, NS),
      lookups,
      storage: derive.storage,
      valueSets: {},
      controlPolicies: { defaultControlPolicy: undefined, collections: {} },
    })['items'];
    if (validator === undefined) throw new Error('no validator derived');
    const jsonSchema = { ...validator.jsonSchema };
    const live = {
      jsonSchema: {
        ...jsonSchema,
        properties: { ...Object(jsonSchema['properties']), value: handWritten },
      },
    };
    return plan({
      from: null,
      to: contract('to', models, { items: { jsonSchema } }),
      schema: [schemaCollection('items', live)],
    });
  }

  it.each<[string, Record<string, unknown>, TypeName, boolean]>([
    ['a string or null', { anyOf: [{ bsonType: 'string' }, { bsonType: 'null' }] }, 'String', true],
    ['null or a string', { anyOf: [{ bsonType: 'null' }, { bsonType: 'string' }] }, 'String', true],
    [
      'a string or null, with the types beside the branches',
      { bsonType: ['string', 'null'], anyOf: [{ bsonType: 'string' }, { bsonType: 'null' }] },
      'String',
      true,
    ],
    ['a double or an int', { anyOf: [{ bsonType: 'double' }, { bsonType: 'int' }] }, 'Int', false],
  ])(
    'only gets the validator of the contract where it allows %s',
    (_title, schema, type, nullable) => {
      expect(planned(planFrom(schema, type, nullable))).toMatchObject({
        labels: [expect.stringMatching(/^Update validator on items\b/)],
        dataLoss: [],
      });
    },
  );
});
