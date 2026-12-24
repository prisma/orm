import { crossRef } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { collectionDocumentShapesOf } from '../src/collection-document-shapes';
import {
  embedMany,
  embedOne,
  type Model,
  model as modelWith,
  objectId,
} from './collection-validator-helpers';
import {
  arrayEnumField,
  arrayField,
  enumField,
  scalarField,
  voArrayField,
  voField,
} from './derive-json-schema-helpers';

const string = () => scalarField('mongo/string@1');

const scalar = (codecId: string, nullable = false) => ({
  nullable,
  type: { kind: 'scalar', codecId },
});
const _id = scalar('mongo/objectId@1');
const text = scalar('mongo/string@1');

const valueObject = (entityName: string) => ({
  kind: 'valueObject',
  plane: 'storage',
  namespaceId: 'unbound',
  entityKind: 'valueObject',
  entityName,
});

const valueSet = (entityName: string) => ({
  plane: 'storage',
  entityKind: 'valueSet',
  namespaceId: 'unbound',
  entityName,
});

function root(
  fields: Parameters<typeof modelWith>[0],
  { collection = 'items', storage, ...extra }: Record<string, unknown> & RootExtra = {},
): Model {
  return modelWith(fields, { ...extra, storage: { collection, ...storage } });
}

type RootExtra = Parameters<typeof modelWith>[1] & { readonly collection?: string };

const itemsOf = (models: Record<string, Model>) => collectionDocumentShapesOf(models)['items'];

describe('collectionDocumentShapesOf', () => {
  it('gives the fields of a plain model, without the settings that say nothing', () => {
    expect(
      itemsOf({
        Item: root({
          _id: objectId(),
          title: string(),
          count: scalarField('mongo/int32@1', true),
          code: {
            nullable: false,
            type: { kind: 'scalar', codecId: 'mongo/string@1', typeParams: {} },
          },
          vector: {
            nullable: false,
            type: { kind: 'scalar', codecId: 'mongo/vector@1', typeParams: { length: 3 } },
          },
        }),
      }),
    ).toStrictEqual([
      {
        fields: {
          _id,
          title: text,
          count: scalar('mongo/int32@1', true),
          code: text,
          vector: {
            nullable: false,
            type: { kind: 'scalar', codecId: 'mongo/vector@1', typeParams: { length: 3 } },
          },
        },
      },
    ]);
  });

  it('keys each field and embedded model by its stored name', () => {
    expect(
      itemsOf({
        Item: root(
          { id: objectId(), title: string() },
          {
            relations: { author: embedOne('Author') },
            storage: {
              fields: { id: { field: '_id' }, title: { field: 't' } },
              relations: { author: { field: 'a' } },
            },
          },
        ),
        Author: modelWith(
          { name: string() },
          { owner: 'Item', storage: { fields: { name: { field: 'n' } } } },
        ),
      }),
    ).toStrictEqual([
      {
        fields: {
          _id,
          t: text,
          a: { nullable: true, type: { kind: 'document', fields: { n: text } } },
        },
      },
    ]);
  });

  it('refers to the storage value set of an enum, in an embedded model too', () => {
    const fields = { role: enumField('mongo/string@1', 'Role') };
    const role = { ...text, valueSet: valueSet('Role') };

    expect(
      itemsOf({
        Item: root(
          { _id: objectId(), ...fields, roles: arrayEnumField('mongo/string@1', 'Role') },
          { relations: { author: embedOne('Author') } },
        ),
        Author: modelWith(fields, { owner: 'Item' }),
      }),
    ).toStrictEqual([
      {
        fields: {
          _id,
          role,
          roles: { ...role, many: { elementNullable: false } },
          author: { nullable: true, type: { kind: 'document', fields: { role } } },
        },
      },
    ]);
  });

  it('leaves out dict: false, which a contract built by hand may hold', () => {
    const labels = { ...scalarField('mongo/string@1'), dict: false } as never;

    expect(itemsOf({ Item: root({ _id: objectId(), labels }) })).toStrictEqual([
      { fields: { _id, labels: text } },
    ]);
  });

  it('keeps the space of an enum another contract space declares', () => {
    const field = enumField('mongo/string@1', 'Role');
    const inSpace = {
      ...field,
      valueSet: { ...valueSet('Role'), plane: 'domain', entityKind: 'enum', spaceId: 'auth' },
    } as typeof field;

    expect(itemsOf({ Item: root({ _id: objectId(), role: inSpace }) })).toStrictEqual([
      { fields: { _id, role: { ...text, valueSet: { ...valueSet('Role'), spaceId: 'auth' } } } },
    ]);
  });

  it('refers to value objects, and keeps list, element and dictionary settings', () => {
    expect(
      itemsOf({
        Item: root({
          _id: objectId(),
          home: voField('Address', true),
          others: voArrayField('Address', false, true),
          tags: arrayField('mongo/string@1', true, true),
          labels: { ...string(), dict: true },
        }),
      }),
    ).toStrictEqual([
      {
        fields: {
          _id,
          home: { nullable: true, type: valueObject('Address') },
          others: {
            nullable: false,
            type: valueObject('Address'),
            many: { elementNullable: true },
          },
          tags: { ...scalar('mongo/string@1', true), many: { elementNullable: true } },
          labels: { ...text, dict: true },
        },
      },
    ]);
  });

  it('writes embedded models in place, one and two levels deep and as lists', () => {
    expect(
      itemsOf({
        Item: root({ _id: objectId() }, { relations: { comments: embedMany('Comment') } }),
        Comment: modelWith(
          { text: string() },
          { owner: 'Item', relations: { author: embedOne('Author') } },
        ),
        Author: modelWith({ name: string() }, { owner: 'Comment' }),
      }),
    ).toStrictEqual([
      {
        fields: {
          _id,
          comments: {
            nullable: true,
            many: { elementNullable: false },
            type: {
              kind: 'document',
              fields: {
                text,
                author: { nullable: true, type: { kind: 'document', fields: { name: text } } },
              },
            },
          },
        },
      },
    ]);
  });

  it('leaves out a property of a field that storage does not know', () => {
    const field = { ...string(), label: 'Title' };

    expect(itemsOf({ Item: root({ _id: objectId(), title: field }) })).toStrictEqual([
      { fields: { _id, title: text } },
    ]);
  });

  it('leaves out reference relations, which are not stored in the document', () => {
    expect(
      itemsOf({
        Item: root(
          { _id: objectId() },
          {
            relations: {
              posts: {
                to: crossRef('Post'),
                cardinality: '1:N',
                on: { localFields: ['_id'], targetFields: ['itemId'] },
              },
            },
          },
        ),
      }),
    ).toStrictEqual([{ fields: { _id } }]);
  });

  describe('variants', () => {
    const task = (extra: Record<string, ReturnType<typeof string>> = {}) =>
      root(
        { ...extra, type: string() },
        {
          storage: {
            fields: {
              ...Object.fromEntries(Object.keys(extra).map((name) => [name, { field: name }])),
              type: { field: 'kind' },
            },
          },
          discriminator: { field: 'type' },
          variants: { bug: crossRef('Bug'), feature: crossRef('Feature') },
        },
      );
    const feature = root({ size: scalarField('mongo/int32@1') }, { base: crossRef('Task') });

    it('holds the fields and embedded models each variant adds, by discriminator value', () => {
      expect(
        itemsOf({
          Task: task({ _id: objectId() }),
          Bug: root({}, { base: crossRef('Task'), relations: { place: embedOne('Place') } }),
          Feature: feature,
          Place: modelWith({ city: string() }, { owner: 'Bug' }),
        }),
      ).toStrictEqual([
        {
          fields: { _id, kind: text },
          discriminator: 'kind',
          variants: {
            bug: {
              fields: {
                place: { nullable: true, type: { kind: 'document', fields: { city: text } } },
              },
            },
            feature: { fields: { size: scalar('mongo/int32@1') } },
          },
        },
      ]);
    });

    it('leaves out a field a variant only restates, and an _id the base leaves to MongoDB', () => {
      expect(
        itemsOf({
          Task: task(),
          Bug: root(
            { _id: objectId(), type: string(), severity: string() },
            {
              base: crossRef('Task'),
              storage: {
                fields: {
                  _id: { field: '_id' },
                  type: { field: 'kind' },
                  severity: { field: 'severity' },
                },
              },
            },
          ),
          Feature: feature,
        }),
      ).toStrictEqual([
        {
          fields: { _id, kind: text },
          discriminator: 'kind',
          variants: {
            bug: { fields: { severity: text } },
            feature: { fields: { size: scalar('mongo/int32@1') } },
          },
        },
      ]);
    });
  });

  describe('several root models in one collection', () => {
    const user = root({ _id: objectId(), email: string() });
    const admin = root({ _id: objectId(), level: scalarField('mongo/int32@1') });

    it('orders the entries by content, whatever the models are called', () => {
      const expected = [
        { fields: { _id, email: text } },
        { fields: { _id, level: scalar('mongo/int32@1') } },
      ];

      expect(itemsOf({ User: user, Admin: admin })).toStrictEqual(expected);
      expect(itemsOf({ A: user, B: admin })).toStrictEqual(expected);
    });

    it('gives one entry for two models stored alike, whatever order their fields have', () => {
      expect(
        itemsOf({
          User: user,
          Person: root(
            { mail: string(), id: objectId() },
            { storage: { fields: { mail: { field: 'email' }, id: { field: '_id' } } } },
          ),
        }),
      ).toStrictEqual([{ fields: { _id, email: text } }]);
    });
  });

  it('adds the objectId _id MongoDB adds when a root model declares none, not to an embedded one', () => {
    expect(
      itemsOf({
        Item: root({ title: string() }, { relations: { author: embedOne('Author') } }),
        Author: modelWith({ name: string() }, { owner: 'Item' }),
      }),
    ).toStrictEqual([
      {
        fields: {
          _id,
          title: text,
          author: { nullable: true, type: { kind: 'document', fields: { name: text } } },
        },
      },
    ]);
  });

  it('keeps a declared _id of another type', () => {
    expect(itemsOf({ Item: root({ _id: string() }) })).toStrictEqual([{ fields: { _id: text } }]);
  });

  it('requires an embedded model stored as _id, since every document has one', () => {
    expect(
      itemsOf({
        Item: root({ title: string() }, { relations: { _id: embedOne('Key') } }),
        Key: modelWith({ part: string() }, { owner: 'Item' }),
      }),
    ).toStrictEqual([
      {
        fields: {
          _id: { nullable: false, type: { kind: 'document', fields: { part: text } } },
          title: text,
        },
      },
    ]);
  });

  it('covers each collection that stores a root model, and needs no control policy', () => {
    expect(
      collectionDocumentShapesOf({
        User: root({ _id: objectId() }, { collection: 'users' }),
        Post: root({ _id: objectId() }, { collection: 'posts' }),
        Address: modelWith({ city: string() }),
      }),
    ).toStrictEqual({ users: [{ fields: { _id } }], posts: [{ fields: { _id } }] });
  });

  it.each([
    {
      name: 'a model that embeds itself',
      models: {
        Node: root({ label: string() }, { relations: { children: embedMany('Node') } }),
      },
      message: 'Model "Node" is embedded inside itself',
    },
    {
      name: 'two models that embed each other',
      models: {
        Folder: root({ name: string() }, { relations: { files: embedMany('File') } }),
        File: modelWith({}, { owner: 'Folder', relations: { folder: embedOne('Folder') } }),
      },
      message: 'Model "Folder" is embedded inside itself',
    },
  ])('refuses $name instead of running for ever', ({ models, message }) => {
    expect(() => collectionDocumentShapesOf(models)).toThrow(message);
  });
});
