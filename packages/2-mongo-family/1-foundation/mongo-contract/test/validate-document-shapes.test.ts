import { coreHash, crossRef, profileHash, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import {
  collectionDocumentShapesOf,
  type MongoDocumentShape,
} from '../src/collection-document-shapes';
import type { MongoContract } from '../src/contract-types';
import { buildMongoNamespace } from '../src/ir/build-mongo-namespace';
import { MongoCollection } from '../src/ir/mongo-collection';
import { MongoStorage } from '../src/ir/mongo-storage';
import { validateMongoStorage } from '../src/validate-storage';
import { embedMany, embedOne, type Model, model, objectId } from './collection-validator-helpers';
import { arrayField, enumField, scalarField, voField } from './derive-json-schema-helpers';

const string = () => scalarField('mongo/string@1');
const text = { nullable: false, type: { kind: 'scalar', codecId: 'mongo/string@1' } } as const;
const id = { nullable: false, type: { kind: 'scalar', codecId: 'mongo/objectId@1' } } as const;

const models: Record<string, Model> = {
  Post: model(
    { _id: objectId(), kind: string(), title: string(), home: voField('Address', true) },
    {
      storage: { collection: 'posts' },
      relations: { author: embedOne('Author'), comments: embedMany('Comment') },
      discriminator: { field: 'kind' },
      variants: { article: crossRef('Article') },
    },
  ),
  Article: model(
    { summary: scalarField('mongo/string@1', true) },
    { storage: { collection: 'posts' }, base: crossRef('Post') },
  ),
  Author: model({ role: enumField('mongo/string@1', 'Role') }, { owner: 'Post' }),
  Comment: model({ text: string(), tags: arrayField('mongo/string@1') }, { owner: 'Post' }),
  Draft: model({ body: string() }, { storage: { collection: 'posts' } }),
};

type Shapes = Readonly<Record<string, unknown>>;

function contractOf(
  contractModels: Record<string, Model>,
  shapes: Shapes = collectionDocumentShapesOf(contractModels),
): MongoContract {
  const names = new Set([
    ...Object.keys(collectionDocumentShapesOf(models)),
    ...Object.keys(shapes),
  ]);
  return {
    target: 'mongo',
    targetFamily: 'mongo',
    roots: {},
    domain: applicationDomainOf({ models: contractModels }),
    storage: new MongoStorage({
      storageHash: coreHash('test'),
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: buildMongoNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: {
            collection: Object.fromEntries(
              [...names].map((name) => [
                name,
                new MongoCollection(
                  shapes[name] === undefined
                    ? {}
                    : { documentShapes: shapes[name] as readonly MongoDocumentShape[] },
                ),
              ]),
            ),
            valueObject: { Address: { fields: { city: string() } } },
            valueSet: { Role: { kind: 'valueSet', values: ['admin'] } as never },
          },
        }),
      },
    }),
    requiredCapabilities: [],
    extensions: {},
    profileHash: profileHash('test'),
    meta: {},
  };
}

function errorsOf(contract: MongoContract): readonly string[] {
  try {
    validateMongoStorage(contract);
    return [];
  } catch (error) {
    const [heading, ...errors] = String((error as Error).message).split('\n- ');
    if (heading !== 'Contract storage validation failed:' || errors.length === 0) throw error;
    return errors;
  }
}

const errorsOfShapes = (posts: unknown) => errorsOf(contractOf(models, { posts }));

const written = collectionDocumentShapesOf(models)['posts'] ?? [];
const [draft, post] = [
  written.find(({ discriminator }) => discriminator === undefined),
  written.find(({ discriminator }) => discriminator !== undefined),
] as [MongoDocumentShape, Extract<MongoDocumentShape, { discriminator: string }>];

const withPostField = (name: string, field: unknown) => [
  draft,
  { ...post, fields: { ...post.fields, [name]: field } },
];

function without<T extends object>(record: T, key: string): Partial<T> {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key)) as Partial<T>;
}

describe('validateMongoStorage() on documentShapes', () => {
  it('accepts what the derivation writes', () => {
    expect(errorsOf(contractOf(models))).toEqual([]);
  });

  it('accepts a contract without them, as 8.0.1 wrote it', () => {
    expect(errorsOf(contractOf(models, {}))).toEqual([]);
  });

  it('accepts an empty list for a collection no root model is stored in', () => {
    expect(
      errorsOf(contractOf(models, { ...collectionDocumentShapesOf(models), logs: [] })),
    ).toEqual([]);
  });

  describe('with fields a model lists as unmapped', () => {
    const { Post, Article, Draft } = models as Record<'Post' | 'Article' | 'Draft', Model>;
    const listing = (each: Model, ...unmappedFields: readonly string[]): Model => ({
      ...each,
      storage: { ...each.storage, unmappedFields },
    });
    const withLegacy = { ...draft, fields: { ...draft.fields, legacy: text } };
    const errorsWith = (changed: Record<string, Model>, posts: unknown = written) =>
      errorsOf(contractOf({ ...models, ...changed }, { posts }));
    const differs = (name: string, what: string) => [
      `Collection "posts" has no entry in documentShapes with exactly the fields that model "${name}" maps and those its unmappedFields list; the closest one differs in ${what}`,
    ];

    it('accepts the field in the entry of the model or the variant that lists it', () => {
      const ofVariant = {
        ...post,
        variants: {
          article: { fields: { ...post.variants['article']?.fields, old: text } },
        },
      };
      expect([
        errorsWith({ Draft: listing(Draft, 'legacy') }, [withLegacy, post]),
        errorsWith({ Post: listing(Post, 'legacy') }, withPostField('legacy', text)),
        errorsWith({ Article: listing(Article, 'old') }, [draft, ofVariant]),
      ]).toEqual([[], [], []]);
    });

    it('accepts an _id of another type than MongoDB gives only when the model lists it', () => {
      const shapes = [post, { fields: { ...draft.fields, _id: text } }];
      expect([
        errorsWith({ Draft: listing(Draft, '_id') }, shapes),
        errorsWith({}, shapes),
      ]).toEqual([[], differs('Draft', 'field "_id"')]);
    });

    it('refuses a field no model lists, and a listed one no entry has', () => {
      expect([
        errorsWith({}, [withLegacy, post]),
        errorsWith({ Draft: listing(Draft, 'legacy') }),
      ]).toEqual([differs('Draft', 'field "legacy"'), differs('Draft', 'field "legacy"')]);
    });

    it('refuses an entry that is the documents of no model', () => {
      expect([
        errorsWith({}, [...written, withLegacy]),
        errorsOf(contractOf(models, { posts: written, logs: [{ fields: { _id: id } }] })),
      ]).toEqual([
        ['Collection "posts" documentShapes[2] is the documents of no model'],
        ['Collection "logs" documentShapes[0] is the documents of no model'],
      ]);
    });

    it.each<[string, Record<string, Model>, string]>([
      [
        'a name the model maps',
        { Draft: listing(Draft, 'body') },
        'Model "Draft" lists "body" in unmappedFields, which a field or embedded model of it or its base is stored under',
      ],
      [
        'a name the base maps',
        { Article: listing(Article, 'title') },
        'Model "Article" lists "title" in unmappedFields, which a field or embedded model of it or its base is stored under',
      ],
      [
        'a name the base lists too',
        { Post: listing(Post, 'old'), Article: listing(Article, 'old') },
        'Model "Article" lists "old" in unmappedFields, which its base "Post" lists too',
      ],
      [
        'a name a variant maps',
        { Post: listing(Post, 'summary') },
        'Model "Article" maps "summary", which its base "Post" lists in unmappedFields',
      ],
      [
        'a name that is no key',
        { Draft: listing(Draft, '__proto__') },
        'Model "Draft" lists "__proto__" in unmappedFields, which JavaScript reads as the prototype of an object rather than as a key',
      ],
      [
        'a name on an embedded model',
        { Author: listing(models['Author'] as Model, 'old') },
        'Model "Author" has unmappedFields, but it has no collection and no base',
      ],
    ])('refuses %s', (_label, changed, expected) => {
      expect(errorsWith(changed)).toEqual([expected]);
    });

    it('refuses them in a contract that records no documentShapes', () => {
      const listed = { ...models, Draft: listing(Draft, 'legacy') };
      expect(errorsOf(contractOf(listed, { posts: undefined }))).toEqual([
        'Model "Draft" has unmappedFields, but the contract has no documentShapes',
      ]);
    });
  });

  it('refuses a contract that records them for some collections only', () => {
    expect(
      errorsOf(
        contractOf(
          { ...models, Log: model({ _id: objectId() }, { storage: { collection: 'logs' } }) },
          { posts: written, logs: undefined },
        ),
      ),
    ).toEqual([
      'Collection "logs" has no documentShapes, but other collections of the contract do',
    ]);
  });

  it.each([
    [
      'a value object storage does not have',
      withPostField('extra', {
        nullable: false,
        type: { ...post.fields['home']?.type, entityName: 'Gone' },
      }),
      'Collection "posts" documentShapes[1].fields.extra refers to value object "Gone" in storage namespace "unbound", which storage does not have',
    ],
    [
      'a value set storage does not have, inside an embedded model',
      withPostField('extra', {
        nullable: true,
        type: {
          kind: 'document',
          fields: {
            role: {
              ...text,
              valueSet: {
                plane: 'storage',
                entityKind: 'valueSet',
                namespaceId: 'unbound',
                entityName: 'Gone',
              },
            },
          },
        },
      }),
      'Collection "posts" documentShapes[1].fields.extra.type.fields.role refers to value set "Gone" in storage namespace "unbound", which storage does not have',
    ],
    [
      'a field that is a list and a dictionary',
      withPostField('extra', { ...text, many: { elementNullable: false }, dict: true }),
      'Collection "posts" documentShapes[1].fields.extra cannot be both a list ("many") and a dictionary',
    ],
    [
      'a stored name that is no key',
      withPostField('extra', {
        nullable: true,
        type: { kind: 'document', fields: JSON.parse(`{"__proto__":${JSON.stringify(text)}}`) },
      }),
      'Collection "posts" documentShapes[1].fields.extra.type.fields.__proto__ is stored as "__proto__", which JavaScript reads as the prototype of an object rather than as a key',
    ],
  ])('refuses %s', (_label, posts, expected) => {
    expect(errorsOfShapes(posts)).toContain(expected);
  });

  it.each([
    ['no _id', without(draft.fields, '_id')],
    ['an optional _id', { ...draft.fields, _id: { ...id, nullable: true } }],
    ['a list as _id', { ...draft.fields, _id: { ...id, many: { elementNullable: false } } }],
  ])('refuses an entry with %s', (_label, fields) => {
    expect(errorsOfShapes([{ fields }, post])).toContain(
      'Collection "posts" documentShapes[0] must have a field "_id" that is required and not a list, since every document has an _id',
    );
  });

  it.each<readonly [string, unknown, string]>([
    [
      'no variants',
      without(post, 'variants'),
      'has "discriminator" but no "variants"; the two are written together',
    ],
    [
      'variants without a discriminator',
      without(post, 'discriminator'),
      'has "variants" but no "discriminator"; the two are written together',
    ],
    [
      'a discriminator that is no field',
      { ...post, discriminator: 'type' },
      'names "type" as its discriminator, which is not one of its fields',
    ],
    ...[
      { ...text, nullable: true },
      { ...text, many: { elementNullable: false } },
      { nullable: false, type: post.fields['home']?.type },
    ].map(
      (kind) =>
        [
          `a discriminator ${JSON.stringify(kind).slice(0, 60)}`,
          { ...post, fields: { ...post.fields, kind } },
          'has discriminator "kind", which must be a required field that holds one scalar value',
        ] as const,
    ),
    [
      'an empty list of variants',
      { ...post, variants: {} },
      'has a discriminator but an empty "variants"',
    ],
    [
      'a variant that repeats a field of the entry',
      {
        ...post,
        variants: { article: { fields: { ...post.variants['article']?.fields, title: text } } },
      },
      'variant "article" repeats field "title", which every document of the entry has',
    ],
  ])('refuses an entry with %s', (_label, entry, expected) => {
    expect(errorsOfShapes([draft, entry])).toContain(
      `Collection "posts" documentShapes[1] ${expected}`,
    );
  });

  describe('against the models', () => {
    const lacks = (what: string) => [
      `Collection "posts" has no entry in documentShapes with exactly the fields that model "Post" maps and those its unmappedFields list; the closest one differs in ${what}`,
    ];

    it.each([
      ['is missing', without(post.fields, 'title')],
      [
        'has another type',
        {
          ...post.fields,
          title: { ...text, type: { kind: 'scalar', codecId: 'mongo/int32@1' } },
        },
      ],
      ['has another nullability', { ...post.fields, title: { ...text, nullable: true } }],
      ['is a list', { ...post.fields, title: { ...text, many: { elementNullable: false } } }],
    ])('refuses a stored field that %s', (_label, fields) => {
      expect(errorsOfShapes([draft, { ...post, fields }])).toEqual(lacks('field "title"'));
    });

    it('refuses a missing field of an embedded model', () => {
      expect(
        errorsOfShapes(
          withPostField('comments', {
            ...post.fields['comments'],
            type: { kind: 'document', fields: { text } },
          }),
        ),
      ).toEqual(lacks('field "comments.tags"'));
    });

    it('refuses variants of an embedded model', () => {
      const author = post.fields['author'];
      expect(
        errorsOfShapes(
          withPostField('author', {
            ...author,
            type: {
              ...author?.type,
              discriminator: 'role',
              variants: { admin: { fields: { level: text } } },
            },
          }),
        ),
      ).toEqual(lacks('field "author"'));
    });

    it('refuses a missing variant, and a missing field of one', () => {
      const other = post.variants['article'];
      expect([
        errorsOfShapes([draft, { ...post, variants: { other } }]),
        errorsOfShapes([draft, { ...post, variants: { article: { fields: {} } } }]),
      ]).toEqual([
        lacks('variant "article", variant "other"'),
        lacks('field "summary" of variant "article"'),
      ]);
    });

    it('refuses fields spread over two entries', () => {
      const { title, ...rest } = post.fields;
      expect(
        errorsOfShapes([
          draft,
          { ...post, fields: rest },
          { ...post, fields: { _id: id, kind: text, title } },
        ]),
      ).toEqual(lacks('field "title"'));
    });

    it('refuses an empty list for a collection a root model is stored in', () => {
      expect(errorsOfShapes([])).toEqual(
        ['Draft', 'Post'].map(
          (name) =>
            `Collection "posts" has no entry in documentShapes with exactly the fields that model "${name}" maps and those its unmappedFields list`,
        ),
      );
    });

    it('accepts a reference to a model, and an enum, of another contract space', () => {
      const role = enumField('mongo/string@1', 'Theirs');
      const Post = model(
        {
          _id: objectId(),
          role: { ...role, valueSet: { ...role.valueSet, spaceId: 'auth' } as never },
        },
        {
          storage: { collection: 'posts' },
          relations: {
            users: {
              to: { ...crossRef('User'), space: 'auth' },
              cardinality: '1:N',
              on: { localFields: ['_id'], targetFields: ['postId'] },
            },
          },
        },
      );

      expect(errorsOf(contractOf({ Post }))).toEqual([]);
    });
  });

  describe('beside a model outside its namespace of the contract', () => {
    const theirs = { ...crossRef('Theirs'), space: 'auth' };
    const other = crossRef('Theirs', 'other');
    const post = (extra: Parameters<typeof model>[1]) =>
      model({ _id: objectId() }, { storage: { collection: 'posts' }, ...extra });
    const shapes = { posts: [{ fields: { _id: id } }] };
    const inSpace = 'which is in contract space "auth"';
    const inNamespace = 'which is in namespace "other"';

    it.each<[string, Model, string]>([
      [
        'embeds one of another space',
        post({ relations: { part: { to: theirs, cardinality: '1:1' } } }),
        `Relation "Post.part" embeds model "Theirs", ${inSpace}. Use a value object, or join on fields to refer to its documents`,
      ],
      [
        'embeds one of another namespace',
        post({ relations: { part: { to: other, cardinality: '1:1' } } }),
        `Relation "Post.part" embeds model "Theirs", ${inNamespace}. Use a value object, or join on fields to refer to its documents`,
      ],
      [
        'has a variant in another space',
        post({ discriminator: { field: '_id' }, variants: { theirs } }),
        `Model "Post" has variant "Theirs", ${inSpace}, but a variant is stored with its base`,
      ],
      [
        'has a variant in another namespace',
        post({ discriminator: { field: '_id' }, variants: { other } }),
        `Model "Post" has variant "Theirs", ${inNamespace}, but a variant is stored with its base`,
      ],
      [
        'is a variant of one in another space',
        post({ base: theirs }),
        `Model "Post" is a variant of "Theirs", ${inSpace}, but a variant is stored with its base`,
      ],
    ])(
      'refuses a model that %s, and accepts it in a contract 8.0.1 wrote',
      (_label, Post, expected) => {
        expect(errorsOf(contractOf({ Post }, shapes))).toEqual([expected]);
        expect(errorsOf(contractOf({ Post }, { posts: undefined }))).toEqual([]);
      },
    );

    it('checks each collection against the models of its own namespace', () => {
      const [here, there] = [string(), scalarField('mongo/int32@1')].map((value) => {
        const Item = model({ _id: objectId(), value }, { storage: { collection: 'posts' } });
        return contractOf({ Item });
      }) as [MongoContract, MongoContract];
      const joined = (first: MongoContract, second: MongoContract): MongoContract => ({
        ...first,
        domain: {
          namespaces: {
            ...first.domain.namespaces,
            other: second.domain.namespaces[UNBOUND_NAMESPACE_ID] ?? { models: {} },
          },
        },
        storage: new MongoStorage({
          storageHash: coreHash('test'),
          namespaces: {
            ...first.storage.namespaces,
            other: buildMongoNamespace({
              id: 'other',
              entries: {
                collection:
                  second.storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries.collection ?? {},
              },
            }),
          },
        }),
      });

      expect(errorsOf(joined(here, there))).toEqual([]);
      const swapped = { ...joined(here, there), domain: joined(there, here).domain };
      expect(errorsOf(swapped)).toHaveLength(2);
    });

    it.each(['other', 'toString'])('refuses a model alone in namespace %s', (namespaceId) => {
      const Item = model({ _id: objectId() }, { storage: { collection: 'posts' } });
      const contract = contractOf({ Item });
      expect(
        errorsOf({
          ...contract,
          domain: {
            namespaces: {
              [namespaceId]: contract.domain.namespaces[UNBOUND_NAMESPACE_ID] ?? { models: {} },
            },
          },
        }),
      ).toEqual([
        `Model "Item" is in namespace "${namespaceId}", but its collection "posts" is in namespace "unbound"`,
        'Collection "posts" documentShapes[0] is the documents of no model',
      ]);
    });
  });

  describe('beside embedded models that belong in more than one place', () => {
    const node = (relations: Model['relations'], extra: Partial<Model> = {}) => ({
      ...model({ _id: objectId() }, { relations, storage: { collection: 'nodes' } }),
      ...extra,
    });
    const part = (extra: Parameters<typeof model>[1] = {}) => model({ name: string() }, extra);
    const shapes = { nodes: [{ fields: { _id: id } }] };

    it.each<[string, Record<string, Model>, string]>([
      [
        'an embedded model without an owner',
        { Node: node({ parts: embedMany('Part') }), Part: part() },
        'Relation "Node.parts" embeds model "Part", which names no owner',
      ],
      [
        'a model embedded in itself',
        { Node: node({ children: embedMany('Node') }) },
        'Relation "Node.children" embeds model "Node", which already holds "Node"',
      ],
      [
        'an embedded variant',
        {
          Node: node(
            { part: embedOne('Leaf') },
            { discriminator: { field: '_id' }, variants: { leaf: crossRef('Leaf') } },
          ),
          Leaf: part({ base: crossRef('Node'), storage: { collection: 'nodes' } }),
        },
        'Relation "Node.part" embeds model "Leaf", which is a variant of "Node"',
      ],
      [
        'a variant that embeds a model',
        {
          Node: node({}, { discriminator: { field: '_id' }, variants: { leaf: crossRef('Leaf') } }),
          Leaf: part({
            base: crossRef('Node'),
            storage: { collection: 'nodes' },
            relations: { part: embedOne('Part') },
          }),
          Part: part({ owner: 'Leaf' }),
        },
        'Relation "Leaf.part" embeds model "Part", but "Leaf" is a variant, which cannot embed a model',
      ],
      [
        'a variant with an owner',
        {
          Node: node({}, { discriminator: { field: '_id' }, variants: { leaf: crossRef('Leaf') } }),
          Leaf: part({ base: crossRef('Node'), owner: 'Node', storage: { collection: 'nodes' } }),
        },
        'Model "Leaf" has owner "Node", but it is a variant of "Node" and is stored with it',
      ],
      [
        'a model with an owner and a collection',
        { Node: node({}), Part: part({ owner: 'Node', storage: { collection: 'nodes' } }) },
        'Model "Part" has owner "Node" and collection "nodes", but a model is stored in one place only',
      ],
      [
        'a reference to an embedded model',
        {
          Node: node({
            parts: {
              to: crossRef('Part'),
              cardinality: '1:N',
              on: { localFields: ['_id'], targetFields: ['name'] },
            },
          }),
          Part: part({ owner: 'Node' }),
        },
        'Relation "Node.parts" refers to documents of model "Part", which has no collection',
      ],
    ])('refuses %s, and accepts it in a contract 8.0.1 wrote', (_label, broken, expected) => {
      expect(errorsOf(contractOf(broken, shapes))).toContain(expected);
      expect(errorsOf(contractOf(broken, { nodes: undefined }))).toEqual([]);
    });

    it('accepts two models that name each other as owner while only one embeds the other', () => {
      const models = {
        A: part({ owner: 'B', relations: { b: embedOne('B') } }),
        B: part({ owner: 'A' }),
      };
      expect(errorsOf(contractOf(models, { posts: [] }))).toEqual([]);
    });

    it('refuses a root without a collection, and accepts it in a contract 8.0.1 wrote', () => {
      const models = { Node: node({ part: embedOne('Part') }), Part: part({ owner: 'Node' }) };
      const withRoot = (contract: MongoContract): MongoContract => ({
        ...contract,
        roots: { parts: crossRef('Part') },
      });

      const shapes = { ...collectionDocumentShapesOf(models), posts: [] };
      expect(errorsOf(withRoot(contractOf(models, shapes)))).toEqual([
        'Root "parts" names model "Part", which has no collection',
      ]);
      expect(errorsOf(withRoot(contractOf(models, { nodes: undefined })))).toEqual([]);
    });
  });
});
