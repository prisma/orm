import { type ControlPolicy, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { assembleDataTypeSupport } from '@internal/framework-components/authoring';
import { extractCodecLookup } from '@internal/framework-components/control';
import type { MongoCollationOptionsInput } from '@internal/mongo-contract';
import { ifDefined } from '@internal/utils/defined';
import { describe, expect, it } from 'vitest';
import { missingRelationIndexesOf, suggestedIndexNameOf } from '../src/add-relation-indexes';
import { buildMongoContractFromDefinition } from '../src/build-contract';
import { field } from '../src/contract-builder';
import type {
  AuthoredContractDefinition,
  AuthoredModelNode,
  AuthoredRelationNode,
  FieldNode,
  IndexNode,
  RelationNode,
} from '../src/contract-definition';
import { nameIndexes } from '../src/name-indexes';
import { prepareIndexes } from '../src/prepare-indexes';
import { mongoFamilyPack, mongoTargetPack, type } from './mongo-test-packs';

const codecLookup = extractCodecLookup([mongoFamilyPack, mongoTargetPack]);
const { support: dataTypes } = assembleDataTypeSupport(
  [mongoFamilyPack, mongoTargetPack],
  (codecId) => codecLookup.descriptorFor(codecId)?.dataType,
);
const stringType = field.scalar(type.String()).__type;
const objectIdType = field.scalar(type.ObjectId()).__type;

function text(fieldName: string): FieldNode {
  return { fieldName, type: stringType, nullable: false, many: false };
}

const id: FieldNode = { ...text('id'), storedName: '_id', type: objectIdType };

function joinedOn(relationName: string, localFields: readonly string[]) {
  return {
    relationName,
    toModel: 'User',
    cardinality: 'N:1',
    nullable: undefined,
    on: { localFields, targetFields: ['id'] },
  } as const satisfies RelationNode;
}

function belongsTo(
  relationName: string,
  localFields: readonly string[],
  index?: boolean,
): AuthoredRelationNode {
  const relation = joinedOn(relationName, localFields);
  return index === undefined ? relation : { ...relation, index };
}

const author = belongsTo('author', ['authorId']);
const user: AuthoredModelNode = { modelName: 'User', collection: 'users', fields: [id] };

function post(overrides: Partial<AuthoredModelNode> = {}): AuthoredModelNode {
  return {
    modelName: 'Post',
    collection: 'posts',
    fields: [id, text('kind'), text('title'), text('authorId'), text('orgId')],
    relations: [author],
    ...overrides,
  };
}

const discriminated = { discriminator: { field: 'kind' } } as const;

function variant(modelName: string, overrides: Partial<AuthoredModelNode>): AuthoredModelNode {
  return {
    modelName,
    base: { model: 'Post', value: { kind: 'string', text: modelName.toLowerCase() } },
    fields: [],
    ...overrides,
  };
}

function definitionOf(
  models: readonly AuthoredModelNode[],
  defaultControlPolicy?: ControlPolicy,
): AuthoredContractDefinition {
  return {
    target: mongoTargetPack,
    models: [user, ...models],
    ...(defaultControlPolicy === undefined ? {} : { defaultControlPolicy }),
    writesCollectionValidators: false,
    warnings: undefined,
  };
}

function outcomeOf(models: readonly AuthoredModelNode[], defaultControlPolicy?: ControlPolicy) {
  const { definition, relationRefusals } = prepareIndexes(
    definitionOf(models, defaultControlPolicy),
    codecLookup,
    dataTypes,
  );
  const built = buildMongoContractFromDefinition(definition, codecLookup, dataTypes);
  if (!built.ok) throw new Error(`refused: ${JSON.stringify(built.failure.refusals)}`);
  const collections = built.value.contract.storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries[
    'collection'
  ] as Record<string, { readonly indexes?: readonly { readonly name: string }[] }>;
  return {
    indexes: JSON.parse(JSON.stringify(collections['posts']?.indexes ?? [])) as readonly {
      readonly name: string;
    }[],
    refusals: relationRefusals,
    warnings: built.value.warnings.map(({ warning }) => warning),
  };
}

function indexNamesOf(models: readonly AuthoredModelNode[], policy?: ControlPolicy) {
  const { indexes, refusals } = outcomeOf(models, policy);
  expect(refusals).toEqual([]);
  return indexes.map(({ name }) => name);
}

const authorIdIndex = {
  kind: 'mongo-index',
  name: 'authorId_1',
  keys: [{ field: 'authorId', direction: 1 }],
};

describe('the relation indexes of prepareIndexes', () => {
  it('adds an ascending index on the stored names of the fields, after the written indexes', () => {
    const { indexes } = outcomeOf([
      post({
        fields: [
          id,
          text('title'),
          { ...text('authorId'), storedName: 'author_id' },
          text('orgId'),
        ],
        indexes: [{ fields: { title: 1 } }],
        relations: [belongsTo('member', ['orgId', 'authorId'])],
      }),
    ]);

    expect(indexes).toEqual([
      { kind: 'mongo-index', name: 'title_1', keys: [{ field: 'title', direction: 1 }] },
      {
        kind: 'mongo-index',
        name: 'orgId_1_author_id_1',
        keys: [
          { field: 'orgId', direction: 1 },
          { field: 'author_id', direction: 1 },
        ],
      },
    ]);
  });

  it.each<[string, AuthoredModelNode]>([
    [
      'the relation says index: false',
      post({ relations: [belongsTo('author', ['authorId'], false)] }),
    ],
    ['its only field is stored as _id', post({ relations: [belongsTo('author', ['id'])] })],
    [
      'the relation does not hold the join fields',
      post({
        relations: [
          {
            relationName: 'author',
            toModel: 'User',
            cardinality: '1:1',
            nullable: true,
            on: { localFields: ['authorId'], targetFields: ['id'] },
          },
        ],
      }),
    ],
  ])('adds none when %s', (_, model) => {
    expect(indexNamesOf([model])).toEqual([]);
  });

  it.each<[string, IndexNode]>([
    ['a plain index', { fields: { authorId: 1 }, options: { name: 'own' } }],
    ['a descending index', { fields: { authorId: -1 }, options: { name: 'own' } }],
    ['a hashed index', { fields: { authorId: 'hashed' }, options: { name: 'own' } }],
    ['a unique index', { fields: { authorId: 1 }, options: { name: 'own', unique: true } }],
    ['sparse: false', { fields: { authorId: 1 }, options: { name: 'own', sparse: false } }],
    ['a longer index', { fields: { authorId: 1, title: -1 }, options: { name: 'own' } }],
  ])('adds none beside %s that serves the relation', (_, index) => {
    expect(indexNamesOf([post({ indexes: [index] })])).toEqual(['own']);
  });

  it.each<[string, IndexNode]>([
    ['sparse', { fields: { authorId: 1 }, options: { name: 'own', sparse: true } }],
    [
      'filtered',
      {
        fields: { authorId: 1 },
        options: { name: 'own', partialFilterExpression: { title: 'x' } },
      },
    ],
    [
      'collated',
      { fields: { authorId: 1 }, options: { name: 'own', collation: { locale: 'en' } } },
    ],
    [
      'on the field as a later key',
      { fields: { title: 1, authorId: 1 }, options: { name: 'own' } },
    ],
    ['a text index', { fields: { authorId: 'text' }, options: { name: 'own' } }],
    ['a 2dsphere index', { fields: { authorId: '2dsphere' }, options: { name: 'own' } }],
    ['a wildcard index', { fields: { authorId: 1, 'title.$**': 1 }, options: { name: 'own' } }],
  ])('adds one beside a named index that is %s', (_, index) => {
    expect(indexNamesOf([post({ indexes: [index] })])).toEqual(['own', 'authorId_1']);
  });

  it('does not count a compound index with the fields in another order', () => {
    expect(
      indexNamesOf([
        post({
          relations: [belongsTo('member', ['orgId', 'authorId'])],
          indexes: [{ fields: { authorId: 1, orgId: 1 } }],
        }),
      ]),
    ).toEqual(['authorId_1_orgId_1', 'orgId_1_authorId_1']);
  });

  it('gives relations on the same leading fields one index, whichever is written first', () => {
    const org = belongsTo('org', ['orgId']);
    const member = belongsTo('member', ['orgId', 'authorId']);

    expect(indexNamesOf([post({ relations: [org, member] })])).toEqual(['orgId_1_authorId_1']);
    expect(indexNamesOf([post({ relations: [member, org] })])).toEqual(['orgId_1_authorId_1']);
  });

  it.each<[string, IndexNode]>([
    ['sparse', { fields: { authorId: 1 }, options: { sparse: true } }],
    ['filtered', { fields: { authorId: 1 }, options: { partialFilterExpression: { title: 'x' } } }],
    ['collated', { fields: { authorId: 1 }, options: { collation: { locale: 'en' } } }],
    ['on another field', { fields: { title: 1 }, options: { name: 'authorId_1' } }],
  ])('refuses the relation when an index that is %s has its name', (_, index) => {
    const { refusals } = outcomeOf([post({ indexes: [index] })]);

    expect(refusals).toEqual([
      {
        kind: 'relationIndexNameTaken',
        key: { kind: 'relation', model: 'Post', relation: 'author' },
        collection: 'posts',
        name: 'authorId_1',
        takenBy: { kind: 'index', model: 'Post', position: 0 },
        takenByUnique: false,
        onVariant: false,
        fields: ['authorId'],
      },
    ]);
  });

  it('refuses each relation that needs the taken name', () => {
    const { refusals } = outcomeOf([
      post({
        relations: [author, belongsTo('editor', ['authorId'])],
        indexes: [{ fields: { authorId: 1 }, options: { sparse: true } }],
      }),
    ]);

    expect(refusals.map(({ key }) => key.relation)).toEqual(['author', 'editor']);
  });

  it('accepts a named plain index for the relation beside a unique index that has its name', () => {
    const unique: IndexNode = { fields: { authorId: 1 }, options: { unique: true, sparse: true } };

    const { refusals } = outcomeOf([post({ indexes: [unique] })]);
    expect(refusals).toMatchObject([{ name: 'authorId_1', takenByUnique: true }]);
    expect(refusals.map(suggestedIndexNameOf)).toEqual(['authorId_lookup']);
    expect(
      indexNamesOf([
        post({
          indexes: [unique, { fields: { authorId: 1 }, options: { name: 'authorId_lookup' } }],
        }),
      ]),
    ).toEqual(['authorId_1', 'authorId_lookup']);
  });

  it.each<[string, MongoCollationOptionsInput | undefined, MongoCollationOptionsInput | undefined]>(
    [
      ['no collation, on a collection with one', { locale: 'en' }, undefined],
      ['no collation, on a collection with the simple one', { locale: 'simple' }, undefined],
      [
        "the collection's collation, with every option written out as MongoDB reports it",
        { locale: 'en' },
        {
          locale: 'en',
          strength: 3,
          caseLevel: false,
          numericOrdering: false,
          maxVariable: 'punct',
          caseFirst: 'off',
          alternate: 'non-ignorable',
          normalization: false,
          backwards: false,
        },
      ],
      ['the simple collation, on a collection without one', undefined, { locale: 'simple' }],
    ],
  )('adds none beside an index with %s', (_, collectionCollation, collation) => {
    expect(
      indexNamesOf([
        post({
          ...(collectionCollation === undefined
            ? {}
            : { collectionOptions: { collation: collectionCollation } }),
          indexes: [
            {
              fields: { authorId: 1 },
              options: { name: 'own', ...ifDefined('collation', collation) },
            },
          ],
        }),
      ]),
    ).toEqual(['own']);
  });

  it('adds one beside an index with the simple collation on a collection with another', () => {
    expect(
      indexNamesOf([
        post({
          collectionOptions: { collation: { locale: 'en' } },
          indexes: [
            { fields: { authorId: 1 }, options: { name: 'own', collation: { locale: 'simple' } } },
          ],
        }),
      ]),
    ).toEqual(['own', 'authorId_1']);
  });

  it('adds none for a relation with two list fields, which MongoDB cannot index together', () => {
    const list = (fieldName: string): FieldNode => ({
      ...text(fieldName),
      many: { elementNullable: false },
    });
    const withLists = (relation: AuthoredRelationNode) =>
      indexNamesOf([
        post({ fields: [id, list('orgIds'), list('authorIds')], relations: [relation] }),
      ]);

    expect(withLists(belongsTo('member', ['orgIds', 'authorIds']))).toEqual([]);
    expect(withLists(belongsTo('author', ['authorIds']))).toEqual(['authorIds_1']);
  });

  it('refuses the second of two relations whose different fields give one name', () => {
    const { refusals } = outcomeOf([
      post({
        fields: [id, text('a'), text('b'), text('a_1_b')],
        relations: [belongsTo('compound', ['a', 'b']), belongsTo('single', ['a_1_b'])],
      }),
    ]);

    expect(refusals).toMatchObject([
      {
        key: { relation: 'single' },
        name: 'a_1_b_1',
        takenBy: { kind: 'relation', model: 'Post', relation: 'compound' },
      },
    ]);
  });

  it('leaves a relation on a field the model does not declare to the builder', () => {
    const { definition, relationRefusals } = prepareIndexes(
      definitionOf([post({ relations: [belongsTo('author', ['missing'])] })]),
      codecLookup,
      dataTypes,
    );
    const built = buildMongoContractFromDefinition(definition, codecLookup, dataTypes);

    expect(relationRefusals).toEqual([]);
    expect(built.ok ? [] : built.failure.refusals.map(({ kind }) => kind)).toEqual([
      'relationLocalFieldUnknown',
    ]);
  });

  describe('for a relation of a variant', () => {
    const base = post({ ...discriminated, fields: [id, text('kind')], relations: [] });
    const withAuthor = { fields: [text('authorId')], relations: [author] };

    it('adds one index over the whole collection, which two variants share', () => {
      expect(
        outcomeOf([base, variant('Article', withAuthor), variant('Video', withAuthor)]).indexes,
      ).toEqual([authorIdIndex]);
    });

    it('adds none when another variant stores two of its fields as lists', () => {
      const list = (fieldName: string): FieldNode => ({
        ...text(fieldName),
        many: { elementNullable: false },
      });
      const article = variant('Article', {
        fields: [text('orgId'), list('memberIds')],
        relations: [belongsTo('member', ['orgId', 'memberIds'])],
      });
      const video = (fields: readonly FieldNode[]) => variant('Video', { fields });
      const orgIds: FieldNode = { ...list('orgIds'), storedName: 'orgId' };

      expect(indexNamesOf([base, article, video([orgIds, list('memberIds')])])).toEqual([]);
      expect(indexNamesOf([base, article, video([text('orgId'), list('memberIds')])])).toEqual([
        'orgId_1_memberIds_1',
      ]);
    });

    it('counts the lists of one document only, with those of its base', () => {
      const list = (fieldName: string): FieldNode => ({
        ...text(fieldName),
        many: { elementNullable: false },
      });
      const member = { relations: [belongsTo('member', ['orgId', 'memberId'])] };

      expect(
        indexNamesOf([
          base,
          variant('Article', { fields: [list('orgId'), text('memberId')], ...member }),
          variant('Video', { fields: [text('orgId'), list('memberId')] }),
        ]),
      ).toEqual(['orgId_1_memberId_1']);
      expect(
        indexNamesOf([
          { ...base, fields: [...base.fields, list('orgId')] },
          variant('Article', { fields: [list('orgId'), text('memberId')], ...member }),
          variant('Video', { fields: [list('memberId')] }),
        ]),
      ).toEqual([]);
    });

    it("adds none beside the variant's own index", () => {
      const { indexes, refusals } = outcomeOf([
        base,
        variant('Article', { ...withAuthor, indexes: [{ fields: { authorId: 1 } }] }),
      ]);

      expect(refusals).toEqual([]);
      expect(indexes).toEqual([{ ...authorIdIndex, partialFilterExpression: { kind: 'article' } }]);
    });

    it("refuses the relation when another variant's index has its name", () => {
      const { refusals } = outcomeOf([
        base,
        variant('Article', withAuthor),
        variant('Video', { fields: [text('authorId')], indexes: [{ fields: { authorId: 1 } }] }),
      ]);

      expect(refusals).toMatchObject([
        {
          key: { model: 'Article', relation: 'author' },
          takenBy: { kind: 'index', model: 'Video', position: 0 },
          onVariant: true,
        },
      ]);
    });
  });

  describe('on a collection Prisma does not manage', () => {
    it.each<ControlPolicy>(['external', 'observed'])('adds none on an %s collection', (policy) => {
      expect(outcomeOf([post({ controlPolicy: policy })])).toEqual({
        indexes: [],
        refusals: [],
        warnings: [],
      });
    });

    it('adds none when an external default governs a managed collection', () => {
      expect(indexNamesOf([post({ controlPolicy: 'managed' })], 'external')).toEqual([]);
    });

    it.each<ControlPolicy>(['external', 'observed', 'tolerated'])(
      'adds one on an %s collection without a warning for index: true',
      (policy) => {
        const { indexes, warnings } = outcomeOf([
          post({ controlPolicy: policy, relations: [belongsTo('author', ['authorId'], true)] }),
        ]);

        expect({ indexes, warnings }).toEqual({ indexes: [authorIdIndex], warnings: [] });
      },
    );

    it('adds one on a tolerated collection and warns, naming index: false', () => {
      const { indexes, warnings } = outcomeOf([post({ controlPolicy: 'tolerated' })]);

      expect(indexes).toEqual([authorIdIndex]);
      expect(warnings).toEqual([
        {
          code: 'PN_RELATION_INDEX_ON_TOLERATED_COLLECTION',
          message:
            'Relation "Post.author" adds the index "authorId_1" to collection "posts", whose control policy is "tolerated". Prisma creates the index only together with the collection, so db verify fails if the collection already exists without it. Set index: false on the relation to leave the index out, or index: true to keep it without this warning.',
          item: 'relation "Post.author" (index "authorId_1" on "posts")',
          summary: expect.stringContaining('index: false'),
        },
      ]);
    });

    it('does not warn when one of two relations on the same fields says index: true', () => {
      const silent = belongsTo('author', ['authorId']);
      const stated = belongsTo('editor', ['authorId'], true);
      for (const relations of [
        [silent, stated],
        [stated, silent],
      ]) {
        const { indexes, warnings } = outcomeOf([post({ controlPolicy: 'tolerated', relations })]);
        expect({ indexes, warnings }).toEqual({ indexes: [authorIdIndex], warnings: [] });
      }
    });

    it.each<[string, Partial<AuthoredModelNode>]>([
      ['index: false', { relations: [belongsTo('author', ['authorId'], false)] }],
      ['an index that serves the relation', { indexes: [{ fields: { authorId: 1 } }] }],
    ])('does not warn on a tolerated collection with %s', (_, overrides) => {
      expect(outcomeOf([post({ controlPolicy: 'tolerated', ...overrides })]).warnings).toEqual([]);
    });
  });
});

describe('missingRelationIndexesOf', () => {
  it('gives one index for the relations it serves, whatever the control policy', () => {
    const definition = nameIndexes({
      target: mongoTargetPack,
      writesCollectionValidators: false,
      warnings: undefined,
      models: [
        { modelName: 'User', collection: 'users', fields: [id] },
        {
          modelName: 'Post',
          collection: 'posts',
          controlPolicy: 'external',
          fields: [
            id,
            text('orgId'),
            text('title'),
            { ...text('authorId'), storedName: 'author_id' },
          ],
          relations: [
            joinedOn('author', ['authorId']),
            joinedOn('editor', ['authorId']),
            joinedOn('org', ['orgId']),
            joinedOn('member', ['orgId', 'authorId']),
            joinedOn('indexed', ['title']),
          ],
          indexes: [{ fields: { title: 1 } }],
        },
      ],
    });
    const relation = (name: string) => ({ kind: 'relation', model: 'Post', relation: name });

    expect(missingRelationIndexesOf(definition, codecLookup, dataTypes)).toEqual([
      {
        model: 'Post',
        fields: ['authorId'],
        relations: [relation('author'), relation('editor')],
      },
      {
        model: 'Post',
        fields: ['orgId', 'authorId'],
        relations: [relation('org'), relation('member')],
      },
    ]);
  });
});
