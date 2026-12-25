import { type ControlPolicy, crossRef } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import type { MongoContract } from '../src/contract-types';
import { deriveContractValidators } from '../src/derive-collection-validators';
import { mongoTypeLookups } from '../src/fake-type-lookups';
import type { MongoCollectionInput } from '../src/ir/mongo-collection';
import { embedMany, type Model, model, objectId } from './collection-validator-helpers';
import { enumField, scalarField, voField } from './derive-json-schema-helpers';

const stored = (label: string) => ({
  jsonSchema: { bsonType: 'object', title: label },
  validationLevel: 'strict' as const,
  validationAction: 'error' as const,
});

function contractWith(
  models: Record<string, Model>,
  collection: Record<string, MongoCollectionInput>,
  entries: Record<string, unknown> = {},
  defaultControlPolicy?: ControlPolicy,
): MongoContract {
  return {
    domain: { namespaces: { unbound: { models } } },
    storage: { namespaces: { unbound: { id: 'unbound', entries: { collection, ...entries } } } },
    defaultControlPolicy,
  } as unknown as MongoContract;
}

const validatorsOf = (contract: MongoContract) =>
  JSON.parse(JSON.stringify(deriveContractValidators(contract, mongoTypeLookups)));

describe('deriveContractValidators', () => {
  it('derives the validators of a contract that holds none, from its own value sets and value objects', () => {
    const contract = contractWith(
      {
        User: model(
          { _id: objectId(), role: enumField('mongo/string@1', 'Role'), home: voField('Address') },
          { storage: { collection: 'users' } },
        ),
      },
      { users: {} },
      {
        valueSet: { Role: { kind: 'valueSet', values: ['user', 'admin'] } },
        valueObject: { Address: { fields: { city: scalarField('mongo/string@1') } } },
      },
    );

    expect(validatorsOf(contract)).toEqual({
      users: {
        kind: 'mongo-validator',
        validationLevel: 'strict',
        validationAction: 'error',
        jsonSchema: {
          bsonType: 'object',
          required: ['_id', 'home', 'role'],
          properties: {
            _id: { bsonType: 'objectId' },
            role: { bsonType: 'string', enum: ['user', 'admin'] },
            home: {
              bsonType: 'object',
              required: ['city'],
              properties: { city: { bsonType: 'string' } },
              additionalProperties: false,
            },
          },
          additionalProperties: false,
        },
      },
    });
  });

  it('leaves out a stored field that no field of the model maps', () => {
    const string = scalarField('mongo/string@1');
    const contract = contractWith(
      {
        Post: model(
          { _id: objectId(), title: string },
          { storage: { collection: 'posts', unmappedFields: ['legacy'] } },
        ),
      },
      {
        posts: {
          documentShapes: [{ fields: { _id: objectId(), title: string, legacy: string } }],
        },
      },
    );

    expect(validatorsOf(contract)).toMatchObject({
      posts: {
        jsonSchema: {
          properties: { _id: { bsonType: 'objectId' }, title: { bsonType: 'string' } },
          additionalProperties: false,
        },
      },
    });
    expect(JSON.stringify(validatorsOf(contract))).not.toContain('legacy');
  });

  it('gives none to a collection that is not managed, by its own policy or the default', () => {
    const models = {
      User: model({ _id: objectId() }, { storage: { collection: 'users' } }),
      Post: model({ _id: objectId() }, { storage: { collection: 'posts' } }),
    };
    const collections = { users: { control: 'managed' as const }, posts: {} };

    expect(Object.keys(validatorsOf(contractWith(models, collections, {}, 'tolerated')))).toEqual([
      'users',
    ]);
    expect(
      Object.keys(
        validatorsOf(contractWith(models, { users: { control: 'tolerated' }, posts: {} })),
      ),
    ).toEqual(['posts']);
  });

  describe('for a model embedded inside itself', () => {
    const Node = model(
      { label: scalarField('mongo/string@1') },
      { storage: { collection: 'nodes' }, relations: { children: embedMany('Node') } },
    );
    const Post = model({ _id: objectId() }, { storage: { collection: 'posts' } });

    it('gives the validator the contract holds, and derives the others', () => {
      const contract = contractWith(
        { Node, Post },
        { nodes: { validator: stored('nodes') }, posts: { validator: stored('posts') } },
      );

      expect(validatorsOf(contract)).toMatchObject({
        nodes: stored('nodes'),
        posts: { jsonSchema: { properties: { _id: { bsonType: 'objectId' } } } },
      });
    });

    it('gives none when the contract holds none', () => {
      expect(validatorsOf(contractWith({ Node }, { nodes: {} }))).toEqual({});
    });

    it('finds it below a variant', () => {
      const contract = contractWith(
        {
          Task: model(
            { type: scalarField('mongo/string@1') },
            {
              storage: { collection: 'nodes' },
              discriminator: { field: 'type' },
              variants: { tree: crossRef('Tree') },
            },
          ),
          Tree: model(
            {},
            {
              storage: { collection: 'nodes' },
              base: crossRef('Task'),
              relations: { branches: embedMany('Branch') },
            },
          ),
          Branch: model({}, { owner: 'Tree', relations: { branches: embedMany('Branch') } }),
        },
        { nodes: { validator: stored('nodes') } },
      );

      expect(validatorsOf(contract)).toMatchObject({ nodes: stored('nodes') });
    });
  });
});
