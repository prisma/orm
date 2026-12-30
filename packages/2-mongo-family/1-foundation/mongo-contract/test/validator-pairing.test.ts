import type { ContractModel } from '@internal/contract/types';
import { Long } from 'bson';
import { describe, expect, it } from 'vitest';
import type { MongoModelStorage } from '../src/contract-types';
import {
  isSameValidatorSchema,
  modelsOfShapes,
  pairValidators,
  type ValidatorPairing,
} from '../src/validator-pairing';
import { parseValidator } from '../src/validator-shapes';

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

function pairSchemas(before: unknown, after: unknown): ValidatorPairing {
  return pairValidators(parseValidator(before), parseValidator(after));
}

/** Each pair as the properties of its two root shapes, without `_id`. */
function rootFields({ rootShapes }: ValidatorPairing) {
  const fields = ({ properties: { _id, ...others } }: { properties: Record<string, unknown> }) =>
    others;
  return rootShapes.map(({ before, after }) => [fields(before), fields(after)]);
}

describe('pairValidators, root models', () => {
  const user = root({ email: STRING });
  const task = root({ title: STRING, done: INT });

  it('pairs equal shapes whatever their order', () => {
    expect(rootFields(pairSchemas(shared(user, task), shared(task, user)))).toEqual([
      [
        { title: STRING, done: INT },
        { title: STRING, done: INT },
      ],
      [{ email: STRING }, { email: STRING }],
    ]);
  });

  it('pairs the only shape on each side, whatever its fields', () => {
    expect(rootFields(pairSchemas(user, task))).toEqual([
      [{ email: STRING }, { title: STRING, done: INT }],
    ]);
  });

  it('pairs a shape whose field changed type with the one that has the same field names', () => {
    const changed = root({ title: STRING, done: LONG });

    expect(rootFields(pairSchemas(shared(user, task), shared(changed, user)))).toEqual([
      [
        { title: STRING, done: INT },
        { title: STRING, done: LONG },
      ],
      [{ email: STRING }, { email: STRING }],
    ]);
  });

  it('leaves a removed model and an added one unpaired', () => {
    const { rootShapes, unpairedBefore, unpairedAfter } = pairSchemas(
      shared(user, task),
      shared(root({ text: STRING }), user),
    );

    expect([
      rootShapes.length,
      unpairedBefore.map(({ properties }) => Object.keys(properties)),
      unpairedAfter.map(({ properties }) => Object.keys(properties)),
    ]).toEqual([1, [['_id', 'title', 'done']], [['_id', 'text']]]);
  });

  it('leaves a shape unpaired when a field was added, also when another shape has those fields', () => {
    const small = root({ x: STRING });
    const large = root({ x: STRING, y: INT });
    const smallWithY = root({ x: STRING, y: STRING });

    expect(rootFields(pairSchemas(shared(small, large), shared(smallWithY, large)))).toEqual([
      [
        { x: STRING, y: INT },
        { x: STRING, y: INT },
      ],
    ]);
  });

  it('leaves two changed shapes with the same field names unpaired', () => {
    const { rootShapes } = pairSchemas(
      shared(root({ x: INT }), root({ x: STRING })),
      shared(root({ x: LONG }), root({ x: { bsonType: 'date' } })),
    );

    expect(rootShapes).toEqual([]);
  });

  it('tells shapes with the same field names apart by their discriminator', () => {
    const base = { kind: STRING, type: STRING };
    const byKind = (x: object) => polymorphic('kind', { a: { x: { ...x } } }, base);
    const byType = (x: object) => polymorphic('type', { a: { x: { ...x } } }, base);

    const { documentShapes } = pairSchemas(
      shared(byKind(INT), byType(STRING)),
      shared(byType(LONG), byKind(LONG)),
    );

    expect(
      documentShapes.map(({ before, after }) => [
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
    expect(rootFields(pairSchemas(shared(user, user), user))).toEqual([
      [{ email: STRING }, { email: STRING }],
    ]);
  });

  it('pairs every copy of a shape in the second validator, and leaves none over', () => {
    const { rootShapes, unpairedBefore, unpairedAfter } = pairSchemas(user, shared(user, user));

    expect([rootShapes.length, unpairedBefore, unpairedAfter]).toEqual([2, [], []]);
  });

  it('pairs nothing with no validator, and names the shapes by the objects that were read', () => {
    const after = parseValidator(shared(user, task));

    const { documentShapes, unpairedAfter } = pairValidators(parseValidator(undefined), after);

    expect(documentShapes).toEqual([]);
    expect(unpairedAfter.every((shape, index) => shape === after.documentShapes[index])).toBe(true);
  });
});

describe('pairValidators, variants', () => {
  const selectedValueOf = ({ discriminator }: ValidatorPairing['unpairedBefore'][number]) =>
    discriminator?.value;
  const matches = (pairing: ValidatorPairing) =>
    pairing.documentShapes.map(({ before, after, matchedBy }) => [
      before.discriminator?.value,
      after.discriminator?.value,
      matchedBy,
    ]);

  it('pairs variants by discriminator value, whatever their order', () => {
    expect(
      matches(
        pairSchemas(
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
    expect(matches(pairSchemas(root({ title: STRING }), polymorphic('type', { bug: {} })))).toEqual(
      [[undefined, 'bug', 'root']],
    );
  });

  it('pairs a variant by its value when the discriminator field changes', () => {
    expect(
      matches(pairSchemas(polymorphic('type', { bug: {} }), polymorphic('kind', { bug: {} }))),
    ).toEqual([['bug', 'bug', 'discriminatorValue']]);
  });

  it('leaves a removed variant and a new one unpaired', () => {
    const { unpairedBefore, unpairedAfter } = pairSchemas(
      polymorphic('type', { bug: {}, story: {} }),
      polymorphic('type', { epic: {}, story: {} }),
    );

    expect([unpairedBefore, unpairedAfter].map((shapes) => shapes.map(selectedValueOf))).toEqual([
      ['bug'],
      ['epic'],
    ]);
  });

  it('leaves no variant over when the root model gives up its variants', () => {
    const { rootShapes, unpairedBefore, unpairedAfter } = pairSchemas(
      polymorphic('type', { bug: {}, story: {} }),
      root({ title: STRING }),
    );

    expect([rootShapes.length, unpairedBefore, unpairedAfter]).toEqual([1, [], []]);
  });

  it('pairs variant branches that select no value by their shapes', () => {
    const branch = (properties: Properties) => ({ required: [], properties });
    const withBranches = (...oneOf: readonly object[]) => ({ ...root({}), oneOf });

    const { documentShapes } = pairSchemas(
      withBranches(branch({ a: STRING }), branch({ b: STRING })),
      withBranches(branch({ b: STRING }), branch({ c: STRING })),
    );

    expect(documentShapes.map(({ after }) => Object.keys(after.properties))).toEqual([
      ['_id', 'b'],
    ]);
  });
});

describe('pairValidators, a new discriminator field', () => {
  it('pairs a variant with the only old one of its value, and with none of two', () => {
    const variant = (field: string) => ({
      required: [field],
      properties: { ...ID, [field]: { enum: ['x'] } },
      additionalProperties: false,
    });
    const task = (...fields: readonly string[]) => ({
      bsonType: 'object',
      required: ['_id'],
      properties: ID,
      oneOf: fields.map(variant),
    });
    const matched = (before: object, after: object) =>
      pairValidators(parseValidator(before), parseValidator(after)).documentShapes.map(
        ({ matchedBy }) => matchedBy,
      );

    expect([
      matched(task('a'), task('c')),
      matched(task('a', 'b'), task('c')),
      matched(task('b', 'a'), task('c')),
    ]).toEqual([['discriminatorValue'], [], []]);
  });
});

describe('isSameValidatorSchema', () => {
  it('compares BSON scalars in any keyword by what they say', () => {
    const atLeast = (minimum: unknown) => root({ size: { bsonType: 'long', minimum } });

    expect([
      isSameValidatorSchema(atLeast(Long.fromNumber(5)), atLeast(5)),
      isSameValidatorSchema(atLeast(Long.fromNumber(5)), atLeast(6)),
    ]).toEqual([true, false]);
  });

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
  type Model = ContractModel<MongoModelStorage>;
  const model = (collection: string, ...fields: readonly string[]): Model => ({
    fields: Object.fromEntries(
      fields.map((name) => [
        name,
        { type: { kind: 'scalar', codecId: 'mongo/string@1' }, nullable: false, many: false },
      ]),
    ),
    relations: {},
    storage: {
      collection,
      fields: Object.fromEntries(fields.map((name) => [name, { field: name }])),
    },
  });
  const User = model('items', '_id', 'email');
  const Task = model('items', 'title');
  const namesOf = (jsonSchema: unknown, models: Readonly<Record<string, Model>>) => {
    const validator = parseValidator(jsonSchema);
    const names = modelsOfShapes(validator, models, 'items');
    return validator.rootShapes.map((shape) => names.get(shape));
  };

  it('names the model with exactly the fields of the shape, whatever the order', () => {
    expect(
      namesOf(shared(root({ title: STRING }), root({ email: STRING })), { User, Task }),
    ).toEqual(['Task', 'User']);
  });

  it('names the only model the collection stores, for a validator with one shape', () => {
    expect(namesOf(root({}), { User, Other: model('others', '_id') })).toEqual(['User']);
  });

  it('names no model for a shape two models could have', () => {
    expect(
      namesOf(shared(root({ email: STRING }), root({ email: INT })), { User, Admin: User }),
    ).toEqual([undefined, undefined]);
  });
});
