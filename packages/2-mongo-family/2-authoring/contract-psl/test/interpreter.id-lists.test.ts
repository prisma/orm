import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import type { ContractModelBase } from '@internal/contract/types';
import { mongoCodecLookup } from '@internal/mongo-contract/test';
import { describe, expect, it } from 'vitest';
import { interpretMongoContract } from './interpreter-test-helpers';
import { mongoDataTypeSupport } from './mongo-type-lookups';

const lookups = {
  scalarTypes: new Map([
    ['String', 'mongo/string@1'],
    ['ObjectId', 'mongo/objectId@1'],
  ]),
  defaultFunctionRegistry: new Map(),
  codecLookup: mongoCodecLookup,
  dataTypes: mongoDataTypeSupport,
} as const;

function schemaOf(post: readonly string[], tag: readonly string[]): string {
  const block = (name: string, lines: readonly string[]) =>
    `model ${name} {\n  id ObjectId @id @map("_id")\n${lines.map((line) => `  ${line}\n`).join('')}}\n`;
  return `${block('Post', post)}\n${block('Tag', tag)}`;
}

function relationsOf(schema: string): Record<string, unknown> {
  const result = interpretMongoContract(schema, lookups);
  if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));
  const models: Record<string, ContractModelBase> | undefined =
    result.value.domain.namespaces['unbound']?.models;
  return Object.fromEntries(
    Object.entries(models ?? {}).map(([name, { relations }]) => [name, relations]),
  );
}

/** Each diagnostic with the schema text its span covers. */
function refusalsOf(schema: string) {
  const result = interpretMongoContract(schema, lookups);
  if (result.ok) throw new Error('Expected interpretation to fail');
  return result.failure.diagnostics.map(({ code, message, span }: ContractSourceDiagnostic) => ({
    code,
    message,
    at: span === undefined ? undefined : schema.slice(span.start.offset, span.end.offset),
  }));
}

const toMany = (model: string, localField: string, targetField: string) => ({
  to: { namespace: 'unbound', model },
  cardinality: '1:N',
  on: { localFields: [localField], targetFields: [targetField] },
});

const TAG_IDS = 'tagIDs ObjectId[]';
const TAGS = 'tags Tag[] @relation(fields: [tagIDs], references: [id])';

describe('Mongo PSL relations over a list of ids', () => {
  it('reads a list on each side as a relation of its own', () => {
    expect(
      relationsOf(
        schemaOf(
          [TAG_IDS, TAGS],
          ['postIDs ObjectId[]', 'posts Post[] @relation(fields: [postIDs], references: [id])'],
        ),
      ),
    ).toEqual({
      Post: { tags: toMany('Tag', 'tagIDs', 'id') },
      Tag: { posts: toMany('Post', 'postIDs', 'id') },
    });
  });

  it('pairs a bare list on the other model with the list of ids', () => {
    expect(relationsOf(schemaOf([TAG_IDS, TAGS], ['posts Post[]']))).toEqual({
      Post: { tags: toMany('Tag', 'tagIDs', 'id') },
      Tag: { posts: toMany('Post', 'id', 'tagIDs') },
    });
  });

  it('needs no field on the other model', () => {
    expect(relationsOf(schemaOf([TAG_IDS, TAGS], []))).toEqual({
      Post: { tags: toMany('Tag', 'tagIDs', 'id') },
      Tag: {},
    });
  });

  it('reads a self-relation, whose bare list is the other direction', () => {
    expect(
      relationsOf(`model Person {
  id           ObjectId   @id @map("_id")
  followingIDs ObjectId[]
  following    Person[]   @relation("follows", fields: [followingIDs], references: [id])
  followers    Person[]   @relation("follows")
}
`),
    ).toEqual({
      Person: {
        following: toMany('Person', 'followingIDs', 'id'),
        followers: toMany('Person', 'id', 'followingIDs'),
      },
    });
  });

  it('tells a list of ids from a single id to the same model by the relation name', () => {
    const post = [
      TAG_IDS,
      'tags Tag[] @relation("all", fields: [tagIDs], references: [id])',
      'mainId ObjectId',
      'main Tag @relation("main", fields: [mainId], references: [id])',
    ];
    expect(relationsOf(schemaOf(post, ['mainOf Post[] @relation("main")']))['Tag']).toEqual({
      mainOf: toMany('Post', 'id', 'mainId'),
    });
    expect(refusalsOf(schemaOf(post, ['mainOf Post[]']))).toMatchObject([
      { code: 'PSL_AMBIGUOUS_BACKRELATION', at: 'mainOf Post[]' },
    ]);
  });

  it('refuses a bare single field on the other model', () => {
    expect(refusalsOf(schemaOf([TAG_IDS, TAGS], ['post Post?']))).toEqual([
      {
        code: 'PSL_NON_UNIQUE_BACKRELATION',
        message:
          'Backrelation field "Tag.post" is singular, but the matching relation on "Post" stores a list of ids ("Post.tagIDs"), so several documents can refer to one "Tag". Make it a list: "post Post[]".',
        at: 'post Post?',
      },
    ]);
  });

  it('refuses fields that names no list, which would be a second way to write a back-reference', () => {
    expect(
      refusalsOf(
        schemaOf(
          ['tagId ObjectId', 'tag Tag @relation(fields: [tagId], references: [id])'],
          ['posts Post[] @relation(fields: [id], references: [tagId])'],
        ),
      ),
    ).toEqual([
      {
        code: 'PSL_INVALID_RELATION_ATTRIBUTE',
        message:
          'List relation field "Tag.posts" names no list in fields. A list relation has fields and references only when its field is a list of ids, such as fields: [tagIDs]. When the other model has the key, remove them: Prisma 8 takes them from the relation field there.',
        at: '@relation(fields: [id], references: [tagId])',
      },
    ]);
  });

  it('says that a key without brackets holds one value', () => {
    expect(refusalsOf(schemaOf(['tagIDs ObjectId', TAGS], ['posts Post[]']))).toEqual([
      {
        code: 'PSL_INVALID_RELATION_ATTRIBUTE',
        message:
          'List relation field "Post.tags" needs a list of ids, but "Post.tagIDs" holds one value. Write "tagIDs ObjectId[]", or make "tags" a single field.',
        at: '@relation(fields: [tagIDs], references: [id])',
      },
    ]);
  });

  it.each([
    ['an unknown argument', 'fields: [tagIDs], references: [id], onDelete: Cascade'],
    ['an unknown field', 'fields: [nope], references: [id]'],
  ])('reports %s once, without calling the relation missing', (_case, args) => {
    expect(
      refusalsOf(
        schemaOf([TAG_IDS, `tags Tag[] @relation("t", ${args})`], ['posts Post[] @relation("t")']),
      ),
    ).toHaveLength(1);
  });

  it.each(['fields: [tagIDs]', 'references: [id]'])('refuses @relation(%s) alone', (argument) => {
    expect(refusalsOf(schemaOf([TAG_IDS, `tags Tag[] @relation(${argument})`], []))).toEqual([
      {
        code: 'PSL_INVALID_RELATION_ATTRIBUTE',
        message:
          'List relation field "Post.tags" has only one of fields and references. Write both when "Post" has a list of the related documents\' ids, or neither when the other model has the key.',
        at: `@relation(${argument})`,
      },
    ]);
  });

  it.each([
    [
      'a single relation field over the list',
      [TAG_IDS, 'tag Tag @relation(fields: [tagIDs], references: [id])'],
      ['posts Post[]'],
      'Relation field "Post.tag" loads one document, but it joins on "Post.tagIDs", which is a list, so several documents can match. Make it a list: "tag Tag[]".',
    ],
    [
      'an optional single relation field over the list',
      [TAG_IDS, 'tag Tag? @relation(fields: [tagIDs], references: [id])'],
      [],
      'Relation field "Post.tag" loads one document, but it joins on "Post.tagIDs", which is a list, so several documents can match. Make it a list: "tag Tag[]".',
    ],
    [
      'a single relation field that refers to the list of the other model',
      [TAG_IDS],
      ['post Post? @relation(fields: [id], references: [tagIDs])'],
      'Relation field "Tag.post" loads one document, but it joins on "Post.tagIDs", which is a list, so several documents can match. Make it a list without fields and references, "post Post[]", and state the relation on "Post": a list relation field there with @relation(fields: [tagIDs], references: [...]).',
    ],
    [
      'a list on both sides',
      [TAG_IDS, 'tags Tag[] @relation(fields: [tagIDs], references: [postIDs])'],
      ['postIDs ObjectId[]', 'posts Post[]'],
      'Relation field "Post.tags" joins two lists, "Post.tagIDs" and "Tag.postIDs". Join a list to a field that holds one value, such as the id.',
    ],
    [
      'a list beside another field',
      [TAG_IDS, 'org String', 'tags Tag[] @relation(fields: [org, tagIDs], references: [org, id])'],
      ['org String', 'posts Post[]'],
      'Relation field "Post.tags" joins on the list "Post.tagIDs" together with another field. Join on the list alone.',
    ],
    [
      'text ids of an ObjectId',
      ['tagIDs String[]', TAGS],
      ['posts Post[]'],
      'Relation field "Post.tags" can never find a document: "Post.tagIDs" is stored as BSON string and "Tag.id" as BSON objectId, and MongoDB never matches the two. Give both fields the same type, or remove the relation.',
    ],
    [
      'a single text key to an ObjectId',
      ['tagId String', 'tag Tag @relation(fields: [tagId], references: [id])'],
      ['posts Post[]'],
      'Relation field "Post.tag" can never find a document: "Post.tagId" is stored as BSON string and "Tag.id" as BSON objectId, and MongoDB never matches the two. Give both fields the same type, or remove the relation.',
    ],
  ])('refuses %s once, at the field that names the key', (_case, post, tag, message) => {
    expect(refusalsOf(schemaOf(post, tag))).toEqual([
      {
        code: 'PSL_INVALID_RELATION_ATTRIBUTE',
        message,
        at: [...post, ...tag].find((line) => line.includes('@relation')),
      },
    ]);
  });

  const variantSchema = (postFields: string) => `model Doc {
  id     ObjectId   @id @map("_id")
  kind   String
  tagIDs ObjectId[]
  @@discriminator(kind)
}

model Post {
  ${postFields}
  tags Tag[] @relation(fields: [tagIDs], references: [id])
  @@base(Doc, "post")
}

model Tag {
  id ObjectId @id @map("_id")
}
`;

  it('refuses a list the model only inherits, and says to repeat it', () => {
    expect(refusalsOf(variantSchema('title String'))).toEqual([
      expect.objectContaining({ code: 'PSL_UNRESOLVED_REFERENCE', at: 'tagIDs' }),
      {
        code: 'PSL_INVALID_RELATION_ATTRIBUTE',
        message:
          'Relation field "Post.tags" joins on "Post.tagIDs", which "Post" only inherits from its base "Doc". Repeat the field in "Post" with the same type and stored name, but without @onCreate or @onUpdate, which the base already gives it.',
        at: 'tags Tag[] @relation(fields: [tagIDs], references: [id])',
      },
    ]);
  });

  it('reads a list of ids of an optional field', () => {
    expect(
      relationsOf(
        schemaOf(
          [TAG_IDS, 'tags Tag[] @relation(fields: [tagIDs], references: [code])'],
          ['code ObjectId?'],
        ),
      )['Post'],
    ).toEqual({ tags: toMany('Tag', 'tagIDs', 'code') });
  });

  it('adds no second refusal to the other side of a named relation on an inherited field', () => {
    const schema = `model Doc {
  id   ObjectId @id @map("_id")
  kind String
  @@discriminator(kind)
}

model Post {
  notes Note[] @relation("notes")
  @@base(Doc, "post")
}

model Note {
  id     ObjectId @id @map("_id")
  postId ObjectId
  post   Post @relation("notes", fields: [postId], references: [id])
}
`;
    expect(refusalsOf(schema).map(({ code }) => code)).toEqual([
      'PSL_UNRESOLVED_REFERENCE',
      'PSL_INVALID_RELATION_ATTRIBUTE',
    ]);
  });

  it('refuses a reference to a field the other model only inherits', () => {
    const schema = `model Doc {
  id   ObjectId @id @map("_id")
  kind String
  @@discriminator(kind)
}

model Post {
  title String
  @@base(Doc, "post")
}

model Note {
  id     ObjectId @id @map("_id")
  postId ObjectId
  post   Post @relation(fields: [postId], references: [id])
}
`;
    expect(refusalsOf(schema)).toEqual([
      expect.objectContaining({ code: 'PSL_UNRESOLVED_REFERENCE', at: 'id' }),
      {
        code: 'PSL_INVALID_RELATION_ATTRIBUTE',
        message:
          'Relation field "Note.post" joins on "Post.id", which "Post" only inherits from its base "Doc". Point the relation at "Doc", or repeat the field in "Post" with the same type and stored name, but without @onCreate or @onUpdate, which the base already gives it.',
        at: 'post   Post @relation(fields: [postId], references: [id])',
      },
    ]);
  });

  it('accepts a list the variant repeats from its base', () => {
    expect(relationsOf(variantSchema('tagIDs ObjectId[]'))['Post']).toEqual({
      tags: toMany('Tag', 'tagIDs', 'id'),
    });
  });
});
