import { describe, expect, it } from 'vitest';
import { defineContract, field, index, model, valueObject } from '../src/contract-builder';
import type { AnyFieldBuilder, AnyModelBuilder, AnyValueObjectBuilder } from '../src/contract-dsl';
import { enumType, member } from '../src/enum-type';
import { mongoFamilyPack, mongoTargetPack, type } from './mongo-test-packs';

const Role = enumType('Role', { codecId: 'mongo/string@1' }, member('Admin', 'admin'));

function taskModels(
  base: { readonly type?: AnyFieldBuilder } = {},
  bugCollection: string | null = 'tasks',
) {
  const Task = model('Task', {
    collection: 'tasks',
    fields: { _id: field.scalar(type.ObjectId()), type: base.type ?? field.scalar(type.String()) },
    discriminator: { field: 'type', variants: { Bug: { value: 'bug' } } },
  });
  const Bug = model('Bug', {
    ...(bugCollection === null ? {} : { collection: bugCollection }),
    base: Task,
    fields: { severity: field.scalar(type.String()) },
  });
  return { Task, Bug };
}

function build(input: {
  readonly models?: Record<string, AnyModelBuilder>;
  readonly valueObjects?: Record<string, AnyValueObjectBuilder>;
}) {
  return () => defineContract({ family: mongoFamilyPack, target: mongoTargetPack, ...input });
}

function refusalOf(run: () => unknown): { code: unknown; meta: unknown } {
  try {
    run();
  } catch (error) {
    const { code, meta } = error as { code: unknown; meta: unknown };
    return { code, meta };
  }
  throw new Error('expected a refusal');
}

describe('defineContract — variant collections', () => {
  it('stores a variant that omits its collection in its base collection', () => {
    const contract = defineContract({
      family: mongoFamilyPack,
      target: mongoTargetPack,
      models: taskModels({}, null),
    });

    expect(contract.domain.namespaces.unbound.models.Bug.storage.collection).toBe('tasks');
  });

  it('refuses a variant stored in another collection than its base', () => {
    expect(refusalOf(build({ models: taskModels({}, 'bugs') }))).toEqual({
      code: 'CONTRACT.COLLECTION_INVALID',
      meta: {
        modelName: 'Bug',
        collection: 'bugs',
        baseModel: 'Task',
        baseCollection: 'tasks',
        reason: 'variant-collection-differs',
      },
    });
  });
});

describe('defineContract — discriminators', () => {
  it('refuses an optional discriminator', () => {
    expect(
      refusalOf(build({ models: taskModels({ type: field.scalar(type.String()).optional() }) })),
    ).toEqual({
      code: 'CONTRACT.ARGUMENT_INVALID',
      meta: { modelName: 'Task', fieldName: 'type', reason: 'discriminator-optional' },
    });
  });

  it('refuses a discriminator that is not text', () => {
    expect(
      refusalOf(build({ models: taskModels({ type: field.scalar(type.Int32()) }) })),
    ).toMatchObject({
      code: 'CONTRACT.ARGUMENT_INVALID',
      meta: { modelName: 'Task', fieldName: 'type', reason: 'discriminator-not-text' },
    });
  });

  it('refuses a discriminator field the model does not declare', () => {
    const Task = model('Task', {
      collection: 'tasks',
      fields: { _id: field.scalar(type.ObjectId()) },
      discriminator: { field: 'kind', variants: { Bug: { value: 'bug' } } },
    });
    const Bug = model('Bug', { collection: 'tasks', base: Task, fields: {} });

    expect(refusalOf(build({ models: { Task, Bug } }))).toEqual({
      code: 'CONTRACT.FIELD_UNKNOWN',
      meta: { modelName: 'Task', fieldName: 'kind', reason: 'discriminator-field-unknown' },
    });
  });

  it('refuses a discriminator no variant names as its base', () => {
    const Task = model('Task', {
      collection: 'tasks',
      fields: { _id: field.scalar(type.ObjectId()), type: field.scalar(type.String()) },
      discriminator: { field: 'type', variants: {} },
    });

    expect(refusalOf(build({ models: { Task } }))).toEqual({
      code: 'CONTRACT.ARGUMENT_INVALID',
      meta: { modelName: 'Task', reason: 'discriminator-without-variants' },
    });
  });

  it('refuses a listed variant that no model declares', () => {
    const Task = model('Task', {
      collection: 'tasks',
      fields: { _id: field.scalar(type.ObjectId()), type: field.scalar(type.String()) },
      discriminator: { field: 'type', variants: { Bug: { value: 'bug' }, Ghost: { value: 'g' } } },
    });
    const Bug = model('Bug', { base: Task, fields: {} });

    expect(refusalOf(build({ models: { Task, Bug } }))).toEqual({
      code: 'CONTRACT.ARGUMENT_INVALID',
      meta: { modelName: 'Task', variant: 'Ghost', reason: 'listed-variant-missing' },
    });
  });

  it('refuses a base that has no discriminator', () => {
    const Task = model('Task', {
      collection: 'tasks',
      fields: { _id: field.scalar(type.ObjectId()) },
    });
    const Bug = model('Bug', { collection: 'tasks', base: Task, fields: {} });

    expect(refusalOf(build({ models: { Task, Bug } }))).toEqual({
      code: 'CONTRACT.ARGUMENT_INVALID',
      meta: { modelName: 'Bug', baseModel: 'Task', reason: 'base-without-discriminator' },
    });
  });

  it('refuses a base the contract does not declare', () => {
    const Bug = model('Bug', { collection: 'tasks', base: 'Task', fields: {} });

    expect(refusalOf(build({ models: { Bug } }))).toEqual({
      code: 'CONTRACT.ARGUMENT_INVALID',
      meta: { modelName: 'Bug', baseModel: 'Task', reason: 'base-unknown' },
    });
  });
});

describe('defineContract — enums', () => {
  it('refuses a value object field typed by an enum the contract does not declare', () => {
    const Address = valueObject('Address', { fields: { role: field.namedType(Role) } });

    expect(refusalOf(build({ valueObjects: { Address } }))).toEqual({
      code: 'CONTRACT.ENUM_UNKNOWN',
      meta: { valueObjectName: 'Address', fieldName: 'role', enumName: 'Role' },
    });
  });
});

describe('defineContract — index shapes', () => {
  function indexed(indexes: Parameters<typeof model>[1]['indexes']) {
    return {
      models: {
        Doc: model('Doc', {
          collection: 'docs',
          fields: {
            _id: field.scalar(type.ObjectId()),
            a: field.scalar(type.String()),
            b: field.scalar(type.String()),
          },
          indexes,
        }),
      },
    };
  }

  it.each([
    ['a unique wildcard index', [index({ '$**': 1 }, { unique: true })], 'unique-wildcard'],
    ['a wildcard with a hashed key', [index({ '$**': 1, a: 'hashed' })], 'wildcard-with-type'],
    ['a hashed index on several fields', [index({ a: 'hashed', b: 1 })], 'hashed-several-fields'],
    [
      'a TTL wildcard index',
      [index({ 'a.$**': 1 }, { expireAfterSeconds: 60 })],
      'ttl-with-wildcard',
    ],
    ['a second text index', [index({ a: 'text' }), index({ b: 'text' })], 'second-text-index'],
    [
      'a wildcard projection without a wildcard key',
      [index({ a: 1 }, { wildcardProjection: { b: 1 } })],
      'projection-without-wildcard',
    ],
  ] as const)('refuses %s', (_, indexes, reason) => {
    expect(refusalOf(build(indexed(indexes)))).toMatchObject({
      code: 'CONTRACT.INDEX_INVALID',
      meta: { modelName: 'Doc', reason },
    });
  });

  it('refuses a collation without a locale', () => {
    const indexes = [
      { fields: { a: 1 as const }, options: { collation: JSON.parse('{"strength":2}') } },
    ];
    expect(refusalOf(build(indexed(indexes)))).toMatchObject({
      code: 'CONTRACT.INDEX_INVALID',
      meta: { modelName: 'Doc', reason: 'collation-without-locale' },
    });
  });
});

describe('defineContract — the collation of text and 2d indexes', () => {
  const en = { locale: 'en' } as const;
  const simple = { locale: 'simple' } as const;
  const fields = {
    _id: field.scalar(type.ObjectId()),
    a: field.scalar(type.String()),
  };

  function docs(
    collation: { readonly locale: string } | undefined,
    indexes: Parameters<typeof model>[1]['indexes'],
  ) {
    return {
      models: {
        Doc: model('Doc', {
          collection: 'docs',
          fields,
          indexes,
          ...(collation && { collectionOptions: { collation } }),
        }),
      },
    };
  }

  it.each([
    ["a text index with its collection's collation", en, index({ a: 'text' })],
    ["a 2d index with its collection's collation", en, index({ a: '2d' })],
    ['a text index that names one', undefined, index({ a: 'text' }, { collation: en })],
    ['a 2d index that names one', undefined, index({ a: '2d' }, { collation: en })],
    [
      'a text index that names one in a simple collection',
      simple,
      index({ a: 'text' }, { collation: en }),
    ],
  ])('refuses %s', (_, collation, refused) => {
    expect(refusalOf(build(docs(collation, [refused])))).toMatchObject({
      code: 'CONTRACT.INDEX_INVALID',
      meta: { modelName: 'Doc', reason: 'text-or-2d-with-collation' },
    });
  });

  it('refuses it on a model written before the one that sets the collation', () => {
    const models = {
      Note: model('Note', { collection: 'docs', fields, indexes: [index({ a: 'text' })] }),
      ...docs(en, []).models,
    };

    expect(refusalOf(build({ models }))).toMatchObject({
      meta: { modelName: 'Note', reason: 'text-or-2d-with-collation' },
    });
  });

  it.each([
    ['a simple text index', en, index({ a: 'text' }, { collation: simple })],
    ['a simple 2d index', en, index({ a: '2d' }, { collation: simple })],
    ['a text index in a simple collection', simple, index({ a: 'text' })],
    ['a 2dsphere index', en, index({ a: '2dsphere' })],
    ['a hashed index', en, index({ a: 'hashed' })],
  ])('accepts %s', (_, collation, accepted) => {
    expect(build(docs(collation, [accepted]))).not.toThrow();
  });
});

describe('defineContract — indexes that differ only in how they write their collation', () => {
  const en = { locale: 'en', strength: 2 } as const;
  const simple = { locale: 'simple' } as const;

  function docs(
    collation: typeof en | typeof simple | undefined,
    second: typeof en | typeof simple,
    name = 'a2',
  ) {
    return {
      models: {
        Doc: model('Doc', {
          collection: 'docs',
          fields: { _id: field.scalar(type.ObjectId()), a: field.scalar(type.String()) },
          indexes: [index({ a: 1 }, { name: 'a1' }), index({ a: 1 }, { name, collation: second })],
          ...(collation && { collectionOptions: { collation } }),
        }),
      },
    };
  }

  it.each([
    ['none and simple, without a default collation', undefined, simple],
    ['none and simple, with simple as the default', simple, simple],
    ['none and the default written out', en, { strength: 2, locale: 'en' } as const],
  ])('refuses two that MongoDB takes for one: %s', (_, collation, second) => {
    expect(refusalOf(build(docs(collation, second)))).toMatchObject({
      code: 'CONTRACT.NAME_DUPLICATE',
      meta: { kind: 'index', collection: 'docs', first: 'Doc', second: 'Doc' },
    });
  });

  it('says why two that write their collation differently are equal', () => {
    expect(build(docs(undefined, simple))).toThrow(
      `Collection "docs" has two equal indexes, and MongoDB cannot hold both: {"fields":{"a":1},"options":{"name":"a1"}} on model "Doc" and {"fields":{"a":1},"options":{"collation":{"locale":"simple"},"name":"a2"}} on model "Doc". An index without a collation gets the collection's default collation, or simple when the collection has none, so their collations are the same. Remove one of them.`,
    );
  });

  it('gives no reason for two simple indexes of which one sets another field', () => {
    const models = {
      Doc: model('Doc', {
        collection: 'docs',
        fields: { _id: field.scalar(type.ObjectId()), a: field.scalar(type.String()) },
        indexes: [
          index({ a: 1 }, { name: 'a1', collation: simple }),
          index({ a: 1 }, { name: 'a2', collation: { ...simple, strength: 1 } }),
        ],
      }),
    };

    expect(build({ models })).toThrow(/on model "Doc"\. Remove one of them\.$/);
  });

  it('does not speak of collations when two indexes differ only in name', () => {
    const models = {
      Doc: model('Doc', {
        collection: 'docs',
        fields: { _id: field.scalar(type.ObjectId()), a: field.scalar(type.String()) },
        indexes: [index({ a: 1 }, { name: 'a1' }), index({ a: 1 }, { name: 'a2' })],
      }),
    };

    expect(build({ models })).toThrow(
      `Collection "docs" has two equal indexes, and MongoDB cannot hold both: {"fields":{"a":1},"options":{"name":"a1"}} on model "Doc" and {"fields":{"a":1},"options":{"name":"a2"}} on model "Doc". Remove one of them.`,
    );
  });

  it('accepts an inheriting index beside a simple one', () => {
    expect(build(docs(en, simple))).not.toThrow();
  });

  describe('and in the type of a number in their filter', () => {
    const from = { $oid: '64b000000000000000000001' };
    const twoIndexes = (name: string) => ({
      Doc: model('Doc', {
        collection: 'docs',
        fields: { _id: field.scalar(type.ObjectId()), a: field.scalar(type.String()) },
        collectionOptions: { collation: en },
        indexes: [
          index(
            { a: 1 },
            { name: 'a1', partialFilterExpression: { _id: { $gte: from }, a: { $gte: 5 } } },
          ),
          index(
            { a: 1 },
            {
              name,
              collation: en,
              partialFilterExpression: { _id: { $gte: from }, a: { $gte: { $numberLong: '5' } } },
            },
          ),
        ],
      }),
    });

    it('refuses two of different names, and shows both as the contract holds them', () => {
      expect(build({ models: twoIndexes('a2') })).toThrow(
        `Collection "docs" has two equal indexes, and MongoDB cannot hold both: {"fields":{"a":1},"options":{"name":"a1","partialFilterExpression":{"_id":{"$gte":{"$oid":"64b000000000000000000001"}},"a":{"$gte":5}}}} on model "Doc" and {"fields":{"a":1},"options":{"collation":{"locale":"en","strength":2},"name":"a2","partialFilterExpression":{"_id":{"$gte":{"$oid":"64b000000000000000000001"}},"a":{"$gte":{"$numberLong":"5"}}}}} on model "Doc". An index without a collation gets the collection's default collation, or simple when the collection has none, so their collations are the same. MongoDB compares the numbers in a filter by value, whatever their type, so their filters are the same. Remove one of them.`,
      );
    });

    it('merges two of one name into the first', () => {
      const contract = build({ models: twoIndexes('a1') })();

      expect(contract.storage.namespaces['unbound']?.entries.collection).toMatchObject({
        docs: {
          indexes: [
            { name: 'a1', partialFilterExpression: { _id: { $gte: from }, a: { $gte: 5 } } },
          ],
        },
      });
    });
  });

  it('merges two of one name into the first', () => {
    const contract = build(docs(undefined, simple, 'a1'))();

    expect(contract.storage.namespaces['unbound']?.entries.collection).toMatchObject({
      docs: { indexes: [{ name: 'a1', keys: [{ field: 'a', direction: 1 }] }] },
    });
  });
});

describe('defineContract — namespaces', () => {
  it('builds into the target default namespace', () => {
    const contract = defineContract({
      family: mongoFamilyPack,
      target: { ...mongoTargetPack, defaultNamespaceId: 'main' },
      models: {
        User: model('User', {
          collection: 'users',
          fields: { _id: field.scalar(type.ObjectId()) },
        }),
      },
    });

    expect(Object.keys(contract.domain.namespaces)).toEqual(['main']);
  });
});
