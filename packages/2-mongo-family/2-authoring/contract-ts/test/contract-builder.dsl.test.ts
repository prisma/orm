import {
  crossRef,
  domainModelsAtDefaultNamespace,
  UNBOUND_NAMESPACE_ID,
  valueObjectsWithCoordinates,
} from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { defineContract, field, index, model, rel, valueObject } from '../src/contract-builder';
import { mongoFamilyPack, mongoTargetPack, type } from './mongo-test-packs';
import { withoutDocumentShapes } from './without-document-shapes';

function strictValidator(jsonSchema: Record<string, unknown>) {
  return {
    kind: 'mongo-validator',
    validationLevel: 'strict',
    validationAction: 'error',
    jsonSchema,
  };
}

describe('mongo contract builder', () => {
  it('authors scalar-list element nullability through many options', () => {
    const Lists = model('Lists', {
      collection: 'lists',
      fields: {
        _id: field.scalar(type.ObjectId()),
        strict: field.scalar(type.String()).many(),
        explicitlyStrict: field.scalar(type.String()).many({ elementsNullable: false }),
        nullableElements: field.scalar(type.String()).many({ elementsNullable: true }),
        fullyNullable: field.scalar(type.String()).optional().many({ elementsNullable: true }),
      },
    });
    const contract = defineContract({
      family: mongoFamilyPack,
      target: mongoTargetPack,
      models: { Lists },
    });
    expect(domainModelsAtDefaultNamespace(contract.domain)['Lists']?.fields).toMatchObject({
      strict: { nullable: false, many: { elementNullable: false } },
      explicitlyStrict: { nullable: false, many: { elementNullable: false } },
      nullableElements: { nullable: false, many: { elementNullable: true } },
      fullyNullable: { nullable: true, many: { elementNullable: true } },
    });
  });

  it('builds a canonical contract for referenced models', () => {
    const User = model('User', {
      collection: 'users',
      fields: {
        _id: field.scalar(type.ObjectId()),
        email: field.scalar(type.String()),
      },
    });

    const Post = model('Post', {
      collection: 'posts',
      fields: {
        _id: field.scalar(type.ObjectId()),
        authorId: field.scalar(type.ObjectId()),
        title: field.scalar(type.String()),
      },
      relations: {
        author: rel.belongsTo(User, {
          from: 'authorId',
          to: User.ref('_id'),
        }),
      },
    });

    const contract = defineContract({
      family: mongoFamilyPack,
      target: mongoTargetPack,
      models: { User, Post },
    });

    expect(contract).toMatchObject({
      targetFamily: 'mongo',
      target: 'mongo',
    });
    expect(contract.roots).toEqual({
      users: crossRef('User'),
      posts: crossRef('Post'),
    });
    expect(
      withoutDocumentShapes(contract.storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries.collection),
    ).toEqual({
      users: {
        kind: 'mongo-collection',
        validator: strictValidator({
          bsonType: 'object',
          additionalProperties: false,
          required: ['_id', 'email'],
          properties: { _id: { bsonType: 'objectId' }, email: { bsonType: 'string' } },
        }),
      },
      posts: {
        kind: 'mongo-collection',
        validator: strictValidator({
          bsonType: 'object',
          additionalProperties: false,
          required: ['_id', 'authorId', 'title'],
          properties: {
            _id: { bsonType: 'objectId' },
            authorId: { bsonType: 'objectId' },
            title: { bsonType: 'string' },
          },
        }),
      },
    });
    expect(domainModelsAtDefaultNamespace(contract.domain)['Post']).toEqual({
      storage: {
        collection: 'posts',
        fields: {
          _id: { field: '_id' },
          authorId: { field: 'authorId' },
          title: { field: 'title' },
        },
      },
      fields: {
        _id: {
          type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
          nullable: false,
          many: false,
        },
        authorId: {
          type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
          nullable: false,
          many: false,
        },
        title: {
          type: { kind: 'scalar', codecId: 'mongo/string@1' },
          nullable: false,
          many: false,
        },
      },
      relations: {
        author: {
          to: crossRef('User'),
          cardinality: 'N:1',
          nullable: false,
          on: {
            localFields: ['authorId'],
            targetFields: ['_id'],
          },
        },
      },
    });
    expect(contract.profileHash).toMatch(/^[a-f0-9]{64}$/);
    expect(contract.storage.storageHash).toMatch(/^[a-f0-9]{64}$/);
  });

  describe('to-one relation nullability', () => {
    const User = model('User', {
      collection: 'users',
      fields: { _id: field.scalar(type.ObjectId()) },
    });

    type ObjectIdField = ReturnType<typeof field.scalar<ReturnType<typeof type.ObjectId>>>;
    function postWith(
      authorId: ObjectIdField | ReturnType<ObjectIdField['optional']>,
      options: object,
    ) {
      const Post = model('Post', {
        collection: 'posts',
        fields: { _id: field.scalar(type.ObjectId()), authorId },
        relations: {
          author: rel.belongsTo(User, { from: 'authorId', to: User.ref('_id'), ...options }),
        },
      });
      return defineContract({
        family: mongoFamilyPack,
        target: mongoTargetPack,
        models: { User, Post },
      });
    }

    function authorRelation(contract: ReturnType<typeof postWith>) {
      return domainModelsAtDefaultNamespace(contract.domain)['Post']?.relations['author'];
    }

    it('belongsTo derives nullable from the local fields when no flag is given', () => {
      expect(authorRelation(postWith(field.scalar(type.ObjectId()), {}))).toMatchObject({
        nullable: false,
      });
      expect(authorRelation(postWith(field.scalar(type.ObjectId()).optional(), {}))).toMatchObject({
        nullable: true,
      });
    });

    it('belongsTo records an explicit optional flag that agrees with the local fields', () => {
      expect(
        authorRelation(postWith(field.scalar(type.ObjectId()).optional(), { optional: true })),
      ).toMatchObject({ nullable: true });
      expect(
        authorRelation(postWith(field.scalar(type.ObjectId()), { optional: false })),
      ).toMatchObject({
        nullable: false,
      });
    });

    it('rejects an optional flag that contradicts the local fields', () => {
      expect(() => postWith(field.scalar(type.ObjectId()), { optional: true })).toThrow(
        expect.objectContaining({
          code: 'CONTRACT.RELATION_INVALID',
          message: expect.stringContaining('Relation "Post.author" is optional'),
        }),
      );
      expect(() => postWith(field.scalar(type.ObjectId()).optional(), { optional: false })).toThrow(
        expect.objectContaining({
          code: 'CONTRACT.RELATION_INVALID',
          message: expect.stringContaining('Relation "Post.author" is required'),
        }),
      );
    });

    it('rejects a local field the model does not declare', () => {
      expect(() => postWith(field.scalar(type.ObjectId()), { from: 'missingId' })).toThrow(
        expect.objectContaining({
          code: 'CONTRACT.RELATION_INVALID',
          message:
            'Relation "Post.author" joins on local field "missingId", which model "Post" does not declare',
          meta: {
            modelName: 'Post',
            relationName: 'author',
            fieldName: 'missingId',
            reason: 'local-field-unknown',
          },
        }),
      );
    });

    it('hasOne reference is always nullable; embeds and hasMany carry no flag', () => {
      const Profile = model('Profile', {
        collection: 'profiles',
        fields: { _id: field.scalar(type.ObjectId()), userId: field.scalar(type.ObjectId()) },
      });
      const Owner = model('Owner', {
        collection: 'owners',
        fields: { _id: field.scalar(type.ObjectId()) },
        relations: {
          profile: rel.hasOne(Profile, { from: '_id', to: Profile.ref('userId') }),
          profiles: rel.hasMany(Profile, { from: '_id', to: Profile.ref('userId') }),
          home: rel.hasOne('Address'),
          addresses: rel.hasMany('Address'),
        },
      });
      const Address = model('Address', {
        owner: Owner,
        fields: { street: field.scalar(type.String()) },
      });
      const contract = defineContract({
        family: mongoFamilyPack,
        target: mongoTargetPack,
        models: { Owner, Profile, Address },
      });
      expect(domainModelsAtDefaultNamespace(contract.domain)['Owner']?.relations).toMatchObject({
        profile: { cardinality: '1:1', nullable: true },
        profiles: expect.not.objectContaining({ nullable: expect.anything() }),
        home: expect.not.objectContaining({ nullable: expect.anything() }),
        addresses: expect.not.objectContaining({ nullable: expect.anything() }),
      });
    });

    it('hasOne does not accept an optional flag', () => {
      const Profile = model('Profile', {
        collection: 'profiles',
        fields: { _id: field.scalar(type.ObjectId()), userId: field.scalar(type.ObjectId()) },
      });
      const relation = rel.hasOne(Profile, {
        from: '_id',
        to: Profile.ref('userId'),
        // @ts-expect-error the side of a one-to-one relation without the foreign key is always nullable
        optional: false,
      });
      expect(relation.__nullable).toBe(true);
    });
  });

  it('supports owned models, polymorphism, and value objects', () => {
    const Address = valueObject('Address', {
      fields: {
        street: field.scalar(type.String()),
        zip: field.scalar(type.String()).optional(),
      },
    });

    const Task = model('Task', {
      collection: 'tasks',
      storageRelations: {
        comments: { field: 'comments' },
      },
      fields: {
        _id: field.scalar(type.ObjectId()),
        type: field.scalar(type.String()),
        title: field.scalar(type.String()),
        metadata: field.valueObject(Address).optional(),
      },
      relations: {
        comments: rel.hasMany('Comment'),
      },
      discriminator: {
        field: 'type',
        variants: {
          Bug: { value: 'bug' },
        },
      },
    });

    const Bug = model('Bug', {
      collection: 'tasks',
      base: Task,
      fields: {
        severity: field.scalar(type.String()),
      },
    });

    const Comment = model('Comment', {
      owner: Task,
      fields: {
        _id: field.scalar(type.ObjectId()),
        text: field.scalar(type.String()),
      },
    });

    const contract = defineContract({
      family: mongoFamilyPack,
      target: mongoTargetPack,
      models: { Task, Bug, Comment },
      valueObjects: { Address },
    });

    expect(contract.roots).toEqual({
      tasks: crossRef('Task'),
    });
    const taskProperties = {
      _id: { bsonType: 'objectId' },
      type: { bsonType: 'string' },
      title: { bsonType: 'string' },
      metadata: {
        oneOf: [
          { bsonType: 'null' },
          {
            bsonType: 'object',
            additionalProperties: false,
            required: ['street'],
            properties: { street: { bsonType: 'string' }, zip: { bsonType: ['null', 'string'] } },
          },
        ],
      },
      comments: {
        bsonType: ['null', 'array'],
        items: {
          bsonType: 'object',
          additionalProperties: false,
          required: ['_id', 'text'],
          properties: { _id: { bsonType: 'objectId' }, text: { bsonType: 'string' } },
        },
      },
    };
    expect(
      withoutDocumentShapes(contract.storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries.collection),
    ).toEqual({
      tasks: {
        kind: 'mongo-collection',
        validator: strictValidator({
          bsonType: 'object',
          required: ['_id', 'title', 'type'],
          properties: taskProperties,
          oneOf: [
            {
              additionalProperties: false,
              required: ['severity', 'type'],
              properties: {
                ...taskProperties,
                type: { enum: ['bug'] },
                severity: { bsonType: 'string' },
              },
            },
          ],
        }),
      },
    });
    expect(
      JSON.parse(
        JSON.stringify(
          Object.fromEntries(
            valueObjectsWithCoordinates(contract.storage).map(({ coordinate, valueObject }) => [
              coordinate.entityName,
              valueObject,
            ]),
          ),
        ),
      ),
    ).toEqual({
      Address: {
        fields: {
          street: {
            type: { kind: 'scalar', codecId: 'mongo/string@1', dataType: 'mongo/string' },
            nullable: false,
            many: false,
          },
          zip: {
            type: { kind: 'scalar', codecId: 'mongo/string@1', dataType: 'mongo/string' },
            nullable: true,
            many: false,
          },
        },
      },
    });
    const models = domainModelsAtDefaultNamespace(contract.domain);
    expect(models['Task']!.storage).toEqual({
      collection: 'tasks',
      fields: {
        _id: { field: '_id' },
        metadata: { field: 'metadata' },
        title: { field: 'title' },
        type: { field: 'type' },
      },
      relations: {
        comments: { field: 'comments' },
      },
    });
    expect(models['Task']!.discriminator).toEqual({ field: 'type' });
    expect(models['Task']!.variants).toEqual({ bug: crossRef('Bug') });
    expect(models['Bug']!.base).toEqual(crossRef('Task'));
    expect(models['Comment']!.owner).toBe('Task');
  });

  it('lowers Mongo indexes into namespaced storage collections', () => {
    const User = model('User', {
      collection: 'users',
      fields: {
        _id: field.scalar(type.ObjectId()),
        email: field.scalar(type.String()),
        createdAt: field.scalar(type.DateTime()),
        location: field.scalar(type.String()),
      },
      indexes: [
        index({ email: 1 }, { unique: true }),
        index({ createdAt: 1 }, { expireAfterSeconds: 3600 }),
        index({ location: '2dsphere' }),
      ],
    });

    const contract = defineContract({
      family: mongoFamilyPack,
      target: mongoTargetPack,
      models: { User },
    });

    expect(
      withoutDocumentShapes(contract.storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries.collection),
    ).toEqual({
      users: {
        kind: 'mongo-collection',
        indexes: [
          {
            kind: 'mongo-index',
            name: 'email_1',
            keys: [{ field: 'email', direction: 1 }],
            unique: true,
          },
          {
            kind: 'mongo-index',
            name: 'createdAt_1',
            keys: [{ field: 'createdAt', direction: 1 }],
            expireAfterSeconds: 3600,
          },
          {
            kind: 'mongo-index',
            name: 'location_2dsphere',
            keys: [{ field: 'location', direction: '2dsphere' }],
          },
        ],
        validator: strictValidator({
          bsonType: 'object',
          additionalProperties: false,
          required: ['_id', 'createdAt', 'email', 'location'],
          properties: {
            _id: { bsonType: 'objectId' },
            email: { bsonType: 'string' },
            createdAt: { bsonType: 'date' },
            location: { bsonType: 'string' },
          },
        }),
      },
    });
  });

  it('supports the double scalar helper', () => {
    const Metric = model('Metric', {
      collection: 'metrics',
      fields: {
        _id: field.scalar(type.ObjectId()),
        value: field.scalar(type.Double()),
      },
    });

    const contract = defineContract({
      family: mongoFamilyPack,
      target: mongoTargetPack,
      models: { Metric },
    });

    expect(domainModelsAtDefaultNamespace(contract.domain)['Metric']?.fields['value']).toEqual({
      type: { kind: 'scalar', codecId: 'mongo/double@1' },
      nullable: false,
      many: false,
    });
  });

  it('supports the Int64BigInt, Int64Number, Decimal128, Binary, Json and Bson type helpers', () => {
    const Post = model('Post', {
      collection: 'posts',
      fields: {
        _id: field.scalar(type.ObjectId()),
        views: field.scalar(type.Int64BigInt()),
        hits: field.scalar(type.Int64Number()),
        price: field.scalar(type.Decimal128()),
        thumbnail: field.scalar(type.Binary()),
        meta: field.scalar(type.Json()),
        raw: field.scalar(type.Bson()),
      },
    });

    const contract = defineContract({
      family: mongoFamilyPack,
      target: mongoTargetPack,
      models: { Post },
    });

    const fields = domainModelsAtDefaultNamespace(contract.domain)['Post']?.fields;
    expect({
      views: fields?.['views'],
      hits: fields?.['hits'],
      price: fields?.['price'],
      thumbnail: fields?.['thumbnail'],
      meta: fields?.['meta'],
      raw: fields?.['raw'],
    }).toEqual({
      views: { many: false, type: { kind: 'scalar', codecId: 'mongo/int64@1' }, nullable: false },
      hits: {
        many: false,
        type: { kind: 'scalar', codecId: 'mongo/int64Number@1' },
        nullable: false,
      },
      price: {
        many: false,
        type: { kind: 'scalar', codecId: 'mongo/decimal128@1' },
        nullable: false,
      },
      thumbnail: {
        many: false,
        type: { kind: 'scalar', codecId: 'mongo/binary@1' },
        nullable: false,
      },
      meta: { many: false, type: { kind: 'scalar', codecId: 'mongo/json@1' }, nullable: false },
      raw: { many: false, type: { kind: 'scalar', codecId: 'mongo/bson@1' }, nullable: false },
    });
  });

  it('merges indexes from multiple models sharing the same collection', () => {
    const TaskBase = model('TaskBase', {
      collection: 'tasks',
      fields: {
        _id: field.scalar(type.ObjectId()),
        type: field.scalar(type.String()),
        title: field.scalar(type.String()),
      },
      indexes: [index({ title: 1 }, { unique: true })],
      discriminator: {
        field: 'type',
        variants: {
          TaskDerived: { value: 'derived' },
        },
      },
    });

    const TaskDerived = model('TaskDerived', {
      collection: 'tasks',
      base: TaskBase,
      fields: {
        expiresAt: field.scalar(type.DateTime()),
      },
      indexes: [index({ expiresAt: 1 }, { expireAfterSeconds: 3600 })],
    });

    const contract = defineContract({
      family: mongoFamilyPack,
      target: mongoTargetPack,
      models: { TaskBase, TaskDerived },
    });

    const taskBaseProperties = {
      _id: { bsonType: 'objectId' },
      type: { bsonType: 'string' },
      title: { bsonType: 'string' },
    };
    expect(
      withoutDocumentShapes(contract.storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries.collection),
    ).toEqual({
      tasks: {
        kind: 'mongo-collection',
        indexes: [
          {
            kind: 'mongo-index',
            name: 'title_1',
            keys: [{ field: 'title', direction: 1 }],
            unique: true,
          },
          {
            kind: 'mongo-index',
            name: 'expiresAt_1',
            keys: [{ field: 'expiresAt', direction: 1 }],
            expireAfterSeconds: 3600,
            partialFilterExpression: { type: 'derived' },
          },
        ],
        validator: strictValidator({
          bsonType: 'object',
          required: ['_id', 'title', 'type'],
          properties: taskBaseProperties,
          oneOf: [
            {
              additionalProperties: false,
              required: ['expiresAt', 'type'],
              properties: {
                ...taskBaseProperties,
                type: { enum: ['derived'] },
                expiresAt: { bsonType: 'date' },
              },
            },
          ],
        }),
      },
    });
  });

  it('merges a plain index into the unique index another model in the collection declares on the same field', () => {
    const TaskBase = model('TaskBase', {
      collection: 'tasks',
      fields: {
        _id: field.scalar(type.ObjectId()),
        type: field.scalar(type.String()),
        title: field.scalar(type.String()),
      },
      indexes: [index({ title: 1 })],
    });

    const TaskAlt = model('TaskAlt', {
      collection: 'tasks',
      fields: {
        _id: field.scalar(type.ObjectId()),
        title: field.scalar(type.String()),
      },
      indexes: [index({ title: 1 }, { unique: true })],
    });

    const contract = defineContract({
      family: mongoFamilyPack,
      target: mongoTargetPack,
      models: { TaskBase, TaskAlt },
    });

    expect(
      JSON.parse(
        JSON.stringify(
          contract.storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries['collection']?.['tasks'],
        ),
      )['indexes'],
    ).toEqual([
      {
        kind: 'mongo-index',
        name: 'title_1',
        keys: [{ field: 'title', direction: 1 }],
        unique: true,
      },
    ]);
  });

  it('rejects indexes on models without collections', () => {
    const Comment = model('Comment', {
      fields: {
        _id: field.scalar(type.ObjectId()),
        text: field.scalar(type.String()),
      },
      indexes: [index({ text: 'text' })],
    });

    expect(() =>
      defineContract({
        family: mongoFamilyPack,
        target: mongoTargetPack,
        models: { Comment },
      }),
    ).toThrow('Model "Comment" defines indexes but has no collection to attach them to.');
    expect(() =>
      defineContract({
        family: mongoFamilyPack,
        target: mongoTargetPack,
        models: { Comment },
      }),
    ).toThrow(expect.objectContaining({ code: 'CONTRACT.COLLECTION_INVALID' }));
  });

  it('rejects index field references that are not declared on the model', () => {
    const User = model('User', {
      collection: 'users',
      fields: {
        _id: field.scalar(type.ObjectId()),
        email: field.scalar(type.String()),
      },
      indexes: [index({ nonexistent: 1 })],
    });

    expect(() =>
      defineContract({
        family: mongoFamilyPack,
        target: mongoTargetPack,
        models: { User },
      }),
    ).toThrow(/User/);
    expect(() =>
      defineContract({
        family: mongoFamilyPack,
        target: mongoTargetPack,
        models: { User },
      }),
    ).toThrow(/nonexistent/);
    expect(() =>
      defineContract({
        family: mongoFamilyPack,
        target: mongoTargetPack,
        models: { User },
      }),
    ).toThrow(expect.objectContaining({ code: 'CONTRACT.FIELD_UNKNOWN' }));
  });

  it('rejects relation targets referencing a field of another model', () => {
    const User = model('User', {
      collection: 'users',
      fields: {
        _id: field.scalar(type.ObjectId()),
      },
    });
    const Post = model('Post', {
      collection: 'posts',
      fields: {
        _id: field.scalar(type.ObjectId()),
      },
    });

    const makeRelation = () =>
      rel.belongsTo(User, {
        from: 'authorId',
        to: Post.ref('_id') as never,
      });

    expect(makeRelation).toThrow('Relation target "User" cannot reference field "Post._id".');
    expect(makeRelation).toThrow(expect.objectContaining({ code: 'CONTRACT.RELATION_INVALID' }));
  });

  it('rejects pack-contributed entity types that collide with reserved helper keys', () => {
    const familyPackWithModelEntityType = {
      ...mongoFamilyPack,
      authoring: { entityTypes: { model: {} } },
    } as unknown as typeof mongoFamilyPack;

    const run = () =>
      defineContract(
        {
          family: familyPackWithModelEntityType,
          target: mongoTargetPack,
        },
        () => ({ models: {} }),
      );

    expect(run).toThrow(/collide with the reserved built-in helper key/);
    expect(run).toThrow(expect.objectContaining({ code: 'CONTRACT.PACK_CONTRIBUTION_INVALID' }));
  });

  it('rejects a pack that registers one path as both an entity and a type alias', () => {
    const familyPackWithAmbiguousPath = {
      ...mongoFamilyPack,
      authoring: {
        type: {
          custom: { Thing: { kind: 'typeAlias', output: { type: { codecId: 'mongo/string@1' } } } },
        },
        entityTypes: {
          custom: {
            Thing: { kind: 'entity', discriminator: 'thing', output: { factory: () => ({}) } },
          },
        },
      },
    } as unknown as typeof mongoFamilyPack;

    expect(() =>
      defineContract({ family: familyPackWithAmbiguousPath, target: mongoTargetPack }, () => ({
        models: {},
      })),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        message: expect.stringContaining('Ambiguous authoring registry path "custom.Thing"'),
      }),
    );
  });

  it('throws once and names the missing field when a multi-key index mixes valid and invalid fields', () => {
    const User = model('User', {
      collection: 'users',
      fields: {
        _id: field.scalar(type.ObjectId()),
        email: field.scalar(type.String()),
      },
      indexes: [index({ email: 1, nonexistent: 1 })],
    });

    let thrown: unknown;
    try {
      defineContract({
        family: mongoFamilyPack,
        target: mongoTargetPack,
        models: { User },
      });
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(Error);
    const message = (thrown as Error).message;
    expect(message).toMatch(/nonexistent/);
    expect(message).toMatch(/User/);
  });

  it('lowers collection options into namespaced storage collections', () => {
    const User = model('User', {
      collection: 'users',
      fields: {
        _id: field.scalar(type.ObjectId()),
        email: field.scalar(type.String()),
      },
      collectionOptions: {
        collation: { locale: 'en', strength: 2 },
        changeStreamPreAndPostImages: { enabled: true },
      },
    });

    const contract = defineContract({
      family: mongoFamilyPack,
      target: mongoTargetPack,
      models: { User },
    });

    expect(
      withoutDocumentShapes(contract.storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries.collection),
    ).toEqual({
      users: {
        kind: 'mongo-collection',
        options: {
          kind: 'mongo-collection-options',
          collation: { kind: 'mongo-collation-options', locale: 'en', strength: 2 },
          changeStreamPreAndPostImages: {
            kind: 'mongo-change-stream-pre-and-post-images-options',
            enabled: true,
          },
        },
        validator: strictValidator({
          bsonType: 'object',
          additionalProperties: false,
          required: ['_id', 'email'],
          properties: { _id: { bsonType: 'objectId' }, email: { bsonType: 'string' } },
        }),
      },
    });
  });

  it('rejects collection options on models without collections', () => {
    const Comment = model('Comment', {
      fields: {
        _id: field.scalar(type.ObjectId()),
        text: field.scalar(type.String()),
      },
      collectionOptions: {
        collation: { locale: 'en' },
      },
    });

    expect(() =>
      defineContract({
        family: mongoFamilyPack,
        target: mongoTargetPack,
        models: { Comment },
      }),
    ).toThrow('Model "Comment" defines collectionOptions but has no collection to attach them to.');
  });

  it('rejects collection options declared by multiple models for the same collection', () => {
    const Task = model('Task', {
      collection: 'tasks',
      fields: {
        _id: field.scalar(type.ObjectId()),
        title: field.scalar(type.String()),
      },
      collectionOptions: {
        collation: { locale: 'en' },
      },
    });
    const Bug = model('Bug', {
      collection: 'tasks',
      fields: {
        _id: field.scalar(type.ObjectId()),
        severity: field.scalar(type.String()),
      },
      collectionOptions: {
        changeStreamPreAndPostImages: { enabled: true },
      },
    });

    expect(() =>
      defineContract({
        family: mongoFamilyPack,
        target: mongoTargetPack,
        models: { Task, Bug },
      }),
    ).toThrow(
      'Collection "tasks" has collectionOptions declared by multiple models. Author collectionOptions on a single model per collection.',
    );
  });

  it('keeps the callback authoring form equivalent to the object literal form', () => {
    const Address = valueObject('Address', {
      fields: {
        street: field.scalar(type.String()),
      },
    });

    const User = model('User', {
      collection: 'users',
      fields: {
        _id: field.scalar(type.ObjectId()),
        address: field.valueObject(Address).optional(),
      },
    });

    const Post = model('Post', {
      collection: 'posts',
      fields: {
        _id: field.scalar(type.ObjectId()),
        authorId: field.scalar(type.ObjectId()),
      },
      relations: {
        author: rel.belongsTo(User, {
          from: 'authorId',
          to: User.ref('_id'),
        }),
      },
    });

    const literalContract = defineContract({
      family: mongoFamilyPack,
      target: mongoTargetPack,
      valueObjects: { Address },
      models: { User, Post },
    });

    const callbackContract = defineContract(
      {
        family: mongoFamilyPack,
        target: mongoTargetPack,
      },
      ({ field, model, rel, valueObject, type }) => {
        const Address = valueObject('Address', {
          fields: {
            street: field.scalar(type.String()),
          },
        });

        const User = model('User', {
          collection: 'users',
          fields: {
            _id: field.scalar(type.ObjectId()),
            address: field.valueObject(Address).optional(),
          },
        });

        const Post = model('Post', {
          collection: 'posts',
          fields: {
            _id: field.scalar(type.ObjectId()),
            authorId: field.scalar(type.ObjectId()),
          },
          relations: {
            author: rel.belongsTo(User, {
              from: 'authorId',
              to: User.ref('_id'),
            }),
          },
        });

        return {
          valueObjects: { Address },
          models: { User, Post },
        };
      },
    );

    expect(callbackContract).toEqual(literalContract);
  });
});
