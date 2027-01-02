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

function refusalsOf(schema: string) {
  const result = interpretMongoContract(schema, lookups);
  return result.ok
    ? []
    : result.failure.diagnostics.map(({ code, message, span }) => ({
        code,
        message,
        at: span === undefined ? undefined : schema.slice(span.start.offset, span.end.offset),
      }));
}

function schemaWith(input: { readonly posts?: string; readonly author: string }): string {
  return `model User {
  id    ObjectId @id @map("_id")
  posts Post[]${input.posts ?? ''}
  @@map("users")
}

model Post {
  id       ObjectId @id @map("_id")
  authorId ObjectId
  author   User @relation(${input.author})
  @@map("posts")
}
`;
}

describe('the index argument of @relation', () => {
  it('refuses an index name and says what to write', () => {
    expect(
      refusalsOf(
        schemaWith({ author: 'fields: [authorId], references: [id], index: "by_author"' }),
      ),
    ).toEqual([
      {
        code: 'PSL_INVALID_RELATION_ATTRIBUTE',
        message:
          'Relation field "Post.author" has index: "by_author", but on MongoDB index takes true or false, not a name. Remove index here. To choose the name of the index, write @@index([authorId], map: "by_author") on model "Post", unless it is there already.',
        at: '@relation(fields: [authorId], references: [id], index: "by_author")',
      },
    ]);
  });

  it('is refused on the side without the fields', () => {
    expect(
      refusalsOf(
        schemaWith({
          posts: ' @relation(index: false)',
          author: 'fields: [authorId], references: [id]',
        }),
      ),
    ).toEqual([
      {
        code: 'PSL_INVALID_RELATION_ATTRIBUTE',
        message:
          'Relation field "User.posts" cannot declare index. Write it on the relation field of "Post" that has fields and references.',
        at: '@relation(index: false)',
      },
    ]);
  });
});

describe('a refusal of a relation whose index name is taken', () => {
  it('names the written index when an index before it was merged into another', () => {
    expect(
      refusalsOf(`model User {
  id ObjectId @id @map("_id")
  @@map("users")
}

model Post {
  id       ObjectId @id @map("_id")
  title    String   @unique
  authorId ObjectId
  author   User @relation(fields: [authorId], references: [id])
  @@index([title])
  @@index([authorId], sparse: true)
  @@map("posts")
}
`),
    ).toEqual([
      {
        code: 'PSL_INVALID_INDEX',
        message:
          'Prisma gives relation field "Post.author" the index "authorId_1" in collection "posts", but @@index([authorId], sparse: true) on model "Post" already has that name and does not serve the relation, because it is sparse and leaves out documents. Give that index another name with `map`, or add `index: false` to @relation if the relation needs no index.',
        at: 'author   User @relation(fields: [authorId], references: [id])',
      },
    ]);
  });
});

describe('the reason in a refusal of a relation whose index name is taken', () => {
  const reasonsOf = (schema: string) =>
    refusalsOf(schema).map(
      ({ message }) =>
        /does not serve the relation, because (.*?)\. /.exec(message)?.[1] ?? message,
    );

  it.each([
    ['@@index([authorId], sparse: true)', 'it is sparse and leaves out documents'],
    [
      String.raw`@@index([authorId], filter: "{\"title\": \"x\"}")`,
      'its filter leaves out documents',
    ],
    [
      '@@index([authorId], collationLocale: "en")',
      'it compares text by another collation than the collection',
    ],
    [
      '@@index([title], map: "authorId_1")',
      "it does not begin with the relation's fields in their order",
    ],
    [
      '@@index([authorId], type: "2dsphere", map: "authorId_1")',
      'not all of its keys are plain ascending or descending ones',
    ],
  ])('of %s is that %s', (written, reason) => {
    expect(
      reasonsOf(`model User {
  id ObjectId @id @map("_id")
  @@map("users")
}

model Post {
  id       ObjectId @id @map("_id")
  title    String
  authorId ObjectId
  author   User @relation(fields: [authorId], references: [id])
  ${written}
  @@map("posts")
}
`),
    ).toEqual([reason]);
  });

  it('of an index on another variant is that it holds only the documents of that variant', () => {
    expect(
      reasonsOf(`model User {
  id ObjectId @id @map("_id")
  @@map("users")
}

model Post {
  id   ObjectId @id @map("_id")
  kind String
  @@discriminator(kind)
  @@map("posts")
}

model Article {
  ownerId ObjectId
  owner   User @relation(fields: [ownerId], references: [id])
  @@base(Post, "article")
}

model Video {
  ownerId ObjectId
  @@index([ownerId])
  @@base(Post, "video")
}
`),
    ).toEqual(['it holds only the documents of that variant']);
  });
});

describe('a refusal of a relation whose index name a unique index has', () => {
  const profile = (indexes: string) => `model User {
  id ObjectId @id @map("_id")
  @@map("users")
}

model Profile {
  id     ObjectId  @id @map("_id")
  userId ObjectId?
  user   User?     @relation(fields: [userId], references: [id])
  @@unique([userId], sparse: true)
  ${indexes}
  @@map("profiles")
}
`;

  it('offers a named plain index, which is accepted, so that uniqueness is not given up', () => {
    expect(refusalsOf(profile(''))).toMatchObject([
      {
        message:
          'Prisma gives relation field "Profile.user" the index "userId_1" in collection "profiles", but @@unique([userId], sparse: true) on model "Profile" already has that name and does not serve the relation, because it is sparse and leaves out documents. Keep that unique index, and write @@index([userId], map: "userId_lookup") on model "Profile" for the relation, or add `index: false` to @relation if the relation needs no index.',
      },
    ]);
    expect(refusalsOf(profile('@@index([userId], map: "userId_lookup")'))).toEqual([]);
  });

  it('is not raised for a unique index with a filter and a name, as the prisma-8 skill writes it', () => {
    const schema = profile('').replace(
      '@@unique([userId], sparse: true)',
      String.raw`@@unique([userId], filter: "{\"userId\": {\"$type\": \"objectId\"}}", map: "userId_unique")`,
    );
    expect(refusalsOf(schema)).toEqual([]);
  });

  it('offers each variant an index with a name of its own, and both are accepted together', () => {
    const variants = (article: string, video: string) => `model User {
  id ObjectId @id @map("_id")
  @@map("users")
}

model Post {
  id   ObjectId @id @map("_id")
  kind String
  @@discriminator(kind)
  @@map("posts")
}

model Article {
  ownerId ObjectId
  owner   User @relation(fields: [ownerId], references: [id])
  @@unique([ownerId], sparse: true)
  ${article}
  @@base(Post, "article")
}

model Video {
  ownerId ObjectId
  owner   User @relation(fields: [ownerId], references: [id])
  ${video}
  @@base(Post, "video")
}
`;
    const offered = refusalsOf(variants('', '')).map(
      ({ message }) => /write (@@index\(.*?\)) on model/.exec(message)?.[1] ?? message,
    );

    expect(offered).toEqual([
      '@@index([ownerId], map: "Article_ownerId_lookup")',
      '@@index([ownerId], map: "Video_ownerId_lookup")',
    ]);
    const [article = '', video = ''] = offered;
    expect(refusalsOf(variants(article, video))).toEqual([]);
  });
});

describe('a refusal of a relation whose index name the index of another relation has', () => {
  const schema = (indexes: string) => `model User {
  id ObjectId @id @map("_id")
  @@map("users")
}

model Pair {
  id ObjectId @id @map("_id")
  a  ObjectId
  b  ObjectId
  @@map("pairs")
}

model Post {
  id       ObjectId @id @map("_id")
  a        ObjectId
  b        ObjectId
  a_1_b    ObjectId
  compound Pair @relation(fields: [a, b], references: [a, b])
  single   User @relation(fields: [a_1_b], references: [id])
  ${indexes}
  @@map("posts")
}
`;

  it('offers a named index for the relation, which is accepted', () => {
    expect(refusalsOf(schema(''))).toEqual([
      {
        code: 'PSL_INVALID_INDEX',
        message:
          'Prisma gives relation field "Post.single" the index "a_1_b_1" in collection "posts", but the index of relation "Post.compound" has the same name. Write @@index([a_1_b], map: "a_1_b_lookup") on model "Post" for this relation, or add `index: false` to @relation if the relation needs no index.',
        at: 'single   User @relation(fields: [a_1_b], references: [id])',
      },
    ]);
    expect(refusalsOf(schema('@@index([a_1_b], map: "a_1_b_lookup")'))).toEqual([]);
  });
});

describe('a refusal of an index the user wrote beside a relation index', () => {
  it('points at the written index', () => {
    expect(
      refusalsOf(`model User {
  id ObjectId @id @map("_id")
  @@map("users")
}

model Post {
  id       ObjectId @id @map("_id")
  title    String   @unique
  authorId ObjectId
  author   User @relation(fields: [authorId], references: [id])
  @@index([authorId])
  @@index([title], sparse: true)
  @@map("posts")
}
`),
    ).toMatchObject([{ code: 'PSL_INVALID_INDEX', at: '@@index([title], sparse: true)' }]);
  });
});
