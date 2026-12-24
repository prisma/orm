import { describe, expect, it } from 'vitest';
import {
  isSameValidatorSchema,
  modelsOfShapes,
  pairValidators,
  type StoredRootModel,
  type ValidatorPairing,
} from '../src/validator-pairing';
import { validatorRootShapesOf } from '../src/validator-shapes';

type Properties = Record<string, Record<string, unknown>>;

const ID = { _id: { bsonType: 'objectId' } };
const STRING = { bsonType: 'string' };
const INT = { bsonType: 'int' };
const LONG = { bsonType: 'long' };

function root(properties: Properties, required = Object.keys(properties)) {
  return {
    bsonType: 'object',
    required: ['_id', ...required],
    properties: { ...ID, ...properties },
    additionalProperties: false,
  };
}

function polymorphic(
  discriminator: string,
  variants: Record<string, Properties>,
  base: Properties = {},
) {
  const properties = { ...ID, [discriminator]: STRING, ...base };
  return {
    bsonType: 'object',
    required: ['_id', discriminator, ...Object.keys(base)],
    properties,
    oneOf: Object.entries(variants).map(([value, own]) => ({
      properties: { ...properties, [discriminator]: { enum: [value] }, ...own },
      required: [discriminator, ...Object.keys(own)],
      additionalProperties: false,
    })),
  };
}

function shared(...roots: readonly object[]) {
  return { bsonType: 'object', anyOf: roots };
}

/** Each pair as the properties of its two root shapes, without `_id`. */
function rootFields({ roots }: ValidatorPairing) {
  const fields = ({ properties: { _id, ...others } }: { properties: Record<string, unknown> }) =>
    others;
  return roots.map(({ before, after }) => [fields(before), fields(after)]);
}

describe('pairValidators, root models', () => {
  const user = root({ email: STRING });
  const task = root({ title: STRING, done: INT });

  it('pairs equal shapes whatever their order', () => {
    expect(rootFields(pairValidators(shared(user, task), shared(task, user)))).toEqual([
      [
        { title: STRING, done: INT },
        { title: STRING, done: INT },
      ],
      [{ email: STRING }, { email: STRING }],
    ]);
  });

  it('pairs the only shape on each side, whatever its fields', () => {
    expect(rootFields(pairValidators(user, task))).toEqual([
      [{ email: STRING }, { title: STRING, done: INT }],
    ]);
  });

  it('pairs a shape whose field changed type with the one that has the same field names', () => {
    const changed = root({ title: STRING, done: LONG });

    expect(rootFields(pairValidators(shared(user, task), shared(changed, user)))).toEqual([
      [
        { title: STRING, done: INT },
        { title: STRING, done: LONG },
      ],
      [{ email: STRING }, { email: STRING }],
    ]);
  });

  it('leaves a removed model and an added one unpaired', () => {
    const { after, roots, unpaired } = pairValidators(
      shared(user, task),
      shared(root({ text: STRING }), user),
    );

    expect([
      after.length,
      roots.length,
      unpaired.map(({ properties }) => Object.keys(properties)),
    ]).toEqual([2, 1, [['_id', 'title', 'done']]]);
  });

  it('leaves a shape unpaired when a field was added, also when another shape has those fields', () => {
    const small = root({ x: STRING });
    const large = root({ x: STRING, y: INT });
    const smallWithY = root({ x: STRING, y: STRING });

    expect(rootFields(pairValidators(shared(small, large), shared(smallWithY, large)))).toEqual([
      [
        { x: STRING, y: INT },
        { x: STRING, y: INT },
      ],
    ]);
  });

  it('leaves two changed shapes with the same field names unpaired', () => {
    const { roots } = pairValidators(
      shared(root({ x: INT }), root({ x: STRING })),
      shared(root({ x: LONG }), root({ x: { bsonType: 'date' } })),
    );

    expect(roots).toEqual([]);
  });

  it('tells shapes with the same field names apart by their discriminator', () => {
    const base = { kind: STRING, type: STRING };
    const byKind = (x: object) => polymorphic('kind', { a: { x: { ...x } } }, base);
    const byType = (x: object) => polymorphic('type', { a: { x: { ...x } } }, base);

    const { documents } = pairValidators(
      shared(byKind(INT), byType(STRING)),
      shared(byType(LONG), byKind(LONG)),
    );

    expect(
      documents.map(({ before, after }) => [
        before.discriminator?.field,
        after.discriminator?.field,
        before.properties['x'],
      ]),
    ).toEqual([
      ['type', 'type', STRING],
      ['kind', 'kind', INT],
    ]);
  });

  it('reads a shape two models share as one', () => {
    expect(rootFields(pairValidators(shared(user, user), user))).toEqual([
      [{ email: STRING }, { email: STRING }],
    ]);
  });

  it('pairs nothing with no validator', () => {
    expect(pairValidators(undefined, user).documents).toEqual([]);
  });
});

describe('pairValidators, variants', () => {
  const matches = (pairing: ValidatorPairing) =>
    pairing.documents.map(({ before, after, matchedBy }) => [
      before.discriminator?.value,
      after.discriminator?.value,
      matchedBy,
    ]);

  it('pairs variants by discriminator value, whatever their order', () => {
    expect(
      matches(
        pairValidators(
          polymorphic('type', { bug: { severity: INT }, story: {} }),
          polymorphic('type', { epic: {}, story: {}, bug: { severity: LONG } }),
        ),
      ),
    ).toEqual([
      ['story', 'story', 'kind'],
      ['bug', 'bug', 'kind'],
    ]);
  });

  it('pairs a new variant with its root when that had no variants', () => {
    expect(
      matches(pairValidators(root({ title: STRING }), polymorphic('type', { bug: {} }))),
    ).toEqual([[undefined, 'bug', 'root']]);
  });

  it('pairs a variant by its value when the discriminator field changes', () => {
    expect(
      matches(pairValidators(polymorphic('type', { bug: {} }), polymorphic('kind', { bug: {} }))),
    ).toEqual([['bug', 'bug', 'discriminatorValue']]);
  });

  it('pairs variant branches that select no value by their shapes', () => {
    const branch = (properties: Properties) => ({ required: [], properties });
    const withBranches = (...oneOf: readonly object[]) => ({ ...root({}), oneOf });

    const { documents } = pairValidators(
      withBranches(branch({ a: STRING }), branch({ b: STRING })),
      withBranches(branch({ b: STRING }), branch({ c: STRING })),
    );

    expect(documents.map(({ after }) => Object.keys(after.properties))).toEqual([['_id', 'b']]);
  });
});

describe('isSameValidatorSchema', () => {
  const a = root({ x: STRING });
  const b = root({ y: STRING });

  it('ignores the order of branches at every depth, and of keys', () => {
    const nested = (branches: readonly object[]) =>
      root({ inner: { bsonType: 'array', items: { oneOf: branches } } });

    expect([
      isSameValidatorSchema(shared(a, b), shared(b, a)),
      isSameValidatorSchema(nested([{ bsonType: 'null' }, a]), nested([a, { bsonType: 'null' }])),
      isSameValidatorSchema(
        polymorphic('type', { bug: {}, epic: {} }),
        polymorphic('type', { epic: {}, bug: {} }),
      ),
      isSameValidatorSchema(
        { bsonType: 'int', description: 'x' },
        { description: 'x', bsonType: 'int' },
      ),
    ]).toEqual([true, true, true, true]);
  });

  it('sees every other difference, also in the order of an enum and in what its members hold', () => {
    expect([
      isSameValidatorSchema(shared(a, b), shared(a, a)),
      isSameValidatorSchema(shared(a, b), shared(a, b, b)),
      isSameValidatorSchema({ enum: ['a', 'b'] }, { enum: ['b', 'a'] }),
      isSameValidatorSchema({ enum: [{ oneOf: [1, 2] }] }, { enum: [{ oneOf: [2, 1] }] }),
    ]).toEqual([false, false, false, false]);
  });
});

describe('modelsOfShapes', () => {
  const model = (...fields: readonly string[]): StoredRootModel => ({
    fields: Object.fromEntries(
      fields.map((name) => [
        name,
        { type: { kind: 'scalar', codecId: 'mongo/string@1' }, nullable: false, many: false },
      ]),
    ),
    relations: {},
    storage: {
      collection: 'items',
      fields: Object.fromEntries(fields.map((name) => [name, { field: name }])),
    },
  });
  const User = model('_id', 'email');
  const Task = model('title');
  const namesOf = (jsonSchema: unknown, models: Readonly<Record<string, StoredRootModel>>) =>
    modelsOfShapes(validatorRootShapesOf(jsonSchema), models);

  it('names the model with exactly the fields of the shape, whatever the order', () => {
    expect(
      namesOf(shared(root({ title: STRING }), root({ email: STRING })), { User, Task }),
    ).toEqual(['Task', 'User']);
  });

  it('names the only model of a validator with one shape', () => {
    expect(namesOf(root({}), { User })).toEqual(['User']);
  });

  it('names no model for a shape two models could have', () => {
    expect(
      namesOf(shared(root({ email: STRING }), root({ email: INT })), {
        User,
        Admin: User,
      }),
    ).toEqual([undefined, undefined]);
  });
});
