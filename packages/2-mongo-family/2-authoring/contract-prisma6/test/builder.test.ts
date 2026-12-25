import { fileURLToPath } from 'node:url';
import { dirname, join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { loadPrisma6Schema, serializeMongoContract } from './support';

const casesDir = join(dirname(fileURLToPath(import.meta.url)), 'builder-cases');

describe('the Prisma 6 reader on the contract builder', () => {
  function indexesOf(serialized: unknown, collection: string): unknown {
    return (
      serialized as {
        storage: {
          namespaces: {
            unbound: { entries: { collection: Record<string, { indexes?: unknown }> } };
          };
        };
      }
    ).storage.namespaces.unbound.entries.collection[collection]?.indexes;
  }

  async function diagnosticsOf(caseName: string) {
    const result = await loadPrisma6Schema(join(casesDir, caseName, 'schema.prisma'));
    if (result.ok) throw new Error('Expected the schema to be refused');
    return result.failure.diagnostics.map(({ code, message, span }) => ({
      code,
      message,
      line: span?.start.line,
    }));
  }

  it.each<[string, string, string, readonly unknown[]]>([
    [
      'the same fields in another order or with another sort',
      'same-fields-other-order',
      'User',
      [
        {
          kind: 'mongo-index',
          name: 'User_email_key',
          keys: [{ field: 'email', direction: -1 }],
          unique: true,
        },
        {
          kind: 'mongo-index',
          name: 'User_email_name_idx',
          keys: [
            { field: 'email', direction: 1 },
            { field: 'name', direction: 1 },
          ],
        },
        {
          kind: 'mongo-index',
          name: 'User_name_email_idx',
          keys: [
            { field: 'name', direction: 1 },
            { field: 'email', direction: 1 },
          ],
        },
        { kind: 'mongo-index', name: 'User_email_idx', keys: [{ field: 'email', direction: 1 }] },
      ],
    ],
    [
      '@unique and @@index with sort: Asc on one field, which Prisma 6 tells apart',
      'unique-and-index-sort-asc',
      'User',
      [
        {
          kind: 'mongo-index',
          name: 'User_email_key',
          keys: [{ field: 'email', direction: 1 }],
          unique: true,
        },
        { kind: 'mongo-index', name: 'User_email_idx', keys: [{ field: 'email', direction: 1 }] },
      ],
    ],
    [
      "@unique on a later model and @@index on an earlier model's field in one collection",
      'unique-on-later-model',
      'people',
      [
        { kind: 'mongo-index', name: 'people_email_idx', keys: [{ field: 'email', direction: 1 }] },
        { kind: 'mongo-index', name: 'people_name_idx', keys: [{ field: 'name', direction: 1 }] },
        {
          kind: 'mongo-index',
          name: 'people_email_key',
          keys: [{ field: 'email', direction: 1 }],
          unique: true,
        },
      ],
    ],
  ])('keeps every index for %s', async (_, caseName, collection, indexes) => {
    const result = await loadPrisma6Schema(join(casesDir, caseName, 'schema.prisma'));
    if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));

    expect(indexesOf(serializeMongoContract(result.value), collection)).toEqual(indexes);
  });

  it.each<[string, string, readonly [readonly [number, string], readonly [number, string]]]>([
    [
      '@unique and @@unique on one field',
      'unique-twice',
      [
        [8, '@unique on field "User.email"'],
        [10, '@@unique([email]) on model "User"'],
      ],
    ],
    [
      '@unique and @@index on one field',
      'unique-and-index',
      [
        [8, '@unique on field "User.email"'],
        [10, '@@index([email]) on model "User"'],
      ],
    ],
    [
      '@@index and @@fulltext on one field',
      'fulltext-and-index',
      [
        [10, '@@index([title]) on model "Post"'],
        [11, '@@fulltext([title]) on model "Post"'],
      ],
    ],
  ])(
    'refuses %s at both indexes, naming the other, as Prisma 6 does',
    async (_, caseName, [first, second]) => {
      const message = (index: string, other: string) =>
        `${index} has the same fields, with the same sort, as ${other}. Prisma 6 refuses this: "Index already exists in the model." Remove one of them.`;
      expect(await diagnosticsOf(caseName)).toEqual([
        {
          code: 'PSL.PRISMA6_MONGO_INDEX_ALREADY_EXISTS',
          message: message(first[1], second[1]),
          line: first[0],
        },
        {
          code: 'PSL.PRISMA6_MONGO_INDEX_ALREADY_EXISTS',
          message: message(second[1], first[1]),
          line: second[0],
        },
      ]);
    },
  );

  it('refuses @unique(sort: Asc) beside @@unique on one field, which MongoDB holds as one index, showing the written sort', async () => {
    expect(await diagnosticsOf('unique-sort-asc-and-unique')).toEqual([
      {
        code: 'PSL.PRISMA6_MONGO_INDEX_ALREADY_EXISTS',
        message:
          '@@unique([email]) on model "User" and @unique(sort: Asc) on field "User.email" are the same index, with the same keys and options, in collection "User". MongoDB cannot hold two identical indexes in one collection. Remove one of them.',
        line: 10,
      },
    ]);
  });

  it('refuses the same @@index on two models in one collection, naming both', async () => {
    expect(await diagnosticsOf('index-on-two-models')).toEqual([
      {
        code: 'PSL.PRISMA6_MONGO_INDEX_ALREADY_EXISTS',
        message:
          '@@index([email]) on model "Admin" and @@index([email]) on model "User" are the same index, with the same keys and options, in collection "people". MongoDB cannot hold two identical indexes in one collection. Remove one of them.',
        line: 18,
      },
    ]);
  });

  it('refuses @@fulltext on one field of two models in one collection', async () => {
    expect(await diagnosticsOf('fulltext-on-two-models')).toEqual([
      {
        code: 'PSL.PRISMA6_MONGO_TEXT_INDEX_LIMIT',
        message:
          'Model "Admin" has a @@fulltext, but another model stored in the same collection has one too; MongoDB allows one text index per collection. Merge the fields into one @@fulltext.',
        line: 18,
      },
    ]);
  });

  it('reports a builder refusal where the schema writes its subject', async () => {
    const result = await loadPrisma6Schema(join(casesDir, 'generated-conflict', 'schema.prisma'));
    if (result.ok) throw new Error('Expected the schema to be refused');

    expect(
      result.failure.diagnostics.map(({ code, message, span }) => ({
        code,
        message,
        line: span?.start.line,
      })),
    ).toEqual([
      {
        code: 'PSL.PRISMA6_MONGO_GENERATED_VALUE_CONFLICT',
        message:
          'Field "Admin.touchedAt" generates its value differently from "User.touchedAt", which is stored in the same field "touchedAt" of collection "people". Give both fields the same @default(now()) or @updatedAt.',
        line: 15,
      },
    ]);
  });

  it('refuses a collection named __proto__', async () => {
    expect(await diagnosticsOf('collection-named-proto')).toEqual([
      {
        code: 'PSL_STORED_NAME_UNSUPPORTED',
        message:
          'Model "User" is stored in collection "__proto__", which JavaScript reads as the prototype of an object rather than as a key. Prisma 8 cannot read or write a collection of that name.',
        line: undefined,
      },
    ]);
  });

  it.each([
    ['a field', 'field-named-proto', 'A field of model "User"', 'field', 8],
    [
      'a composite type member',
      'composite-member-named-proto',
      'A field of composite type "Address"',
      'field',
      7,
    ],
    ['a relation', 'relation-named-proto', 'A relation of model "User"', 'relation', 9],
    ['a back relation', 'back-relation-named-proto', 'A relation of model "User"', 'relation', 8],
  ])('refuses %s named __proto__, at its declaration', async (_, caseName, subject, kind, line) => {
    expect(await diagnosticsOf(caseName)).toEqual([
      {
        code: 'PSL_STORED_NAME_UNSUPPORTED',
        message: `${subject} is named "__proto__", which JavaScript reads as the prototype of an object rather than as a key. Prisma 8 cannot read or write a ${kind} of that name.`,
        line,
      },
    ]);
  });

  it('rejects a second native type on model and composite fields', async () => {
    const result = await loadPrisma6Schema(
      join(casesDir, 'duplicate-native-types', 'schema.prisma'),
    );
    expect(result.ok ? [] : result.failure.diagnostics).toMatchObject([
      {
        code: 'PSL_DUPLICATE_ATTRIBUTE',
        message: 'Native type declared more than once on field "X.n".',
        span: { start: { line: 7, column: 17 } },
      },
      {
        code: 'PSL_DUPLICATE_ATTRIBUTE',
        message: 'Native type declared more than once on field "Details.n".',
        span: { start: { line: 12, column: 18 } },
      },
    ]);
  });

  it('reports duplicate attributes on models, fields, enums and members', async () => {
    const result = await loadPrisma6Schema(join(casesDir, 'duplicate-attributes', 'schema.prisma'));
    expect(result.ok ? [] : result.failure.diagnostics).toMatchObject([
      { code: 'PSL_DUPLICATE_ATTRIBUTE', span: { start: { line: 6, column: 31 } } },
      { code: 'PSL_DUPLICATE_ATTRIBUTE', span: { start: { line: 6, column: 48 } } },
      { code: 'PSL_DUPLICATE_ATTRIBUTE', span: { start: { line: 7, column: 22 } } },
      { code: 'PSL_DUPLICATE_ATTRIBUTE', span: { start: { line: 9, column: 3 } } },
      { code: 'PSL_DUPLICATE_ATTRIBUTE', span: { start: { line: 12, column: 19 } } },
      { code: 'PSL_DUPLICATE_ATTRIBUTE', span: { start: { line: 14, column: 3 } } },
      { code: 'PSL_DUPLICATE_ATTRIBUTE', span: { start: { line: 20, column: 3 } } },
    ]);
  });

  it('rejects a second @relation once per field in either order', async () => {
    const result = await loadPrisma6Schema(join(casesDir, 'duplicate-relation', 'schema.prisma'));
    expect(result.ok ? [] : result.failure.diagnostics).toMatchObject([
      { code: 'PSL_DUPLICATE_ATTRIBUTE', span: { start: { line: 15, column: 27 } } },
      { code: 'PSL_DUPLICATE_ATTRIBUTE', span: { start: { line: 21, column: 60 } } },
      { code: 'PSL_DUPLICATE_ATTRIBUTE', span: { start: { line: 27, column: 60 } } },
    ]);
  });

  it('reports a relation on a refused field once, at the field', async () => {
    const result = await loadPrisma6Schema(
      join(casesDir, 'relation-on-rejected-field', 'schema.prisma'),
    );
    if (result.ok) throw new Error('Expected the schema to be refused');

    expect(
      result.failure.diagnostics.map(({ code, span }) => ({ code, line: span?.start.line })),
    ).toEqual([
      { code: 'PSL.PRISMA6_MONGO_UPDATED_AT_TYPE_UNSUPPORTED', line: 7 },
      { code: 'PSL.PRISMA6_MONGO_UPDATED_AT_TYPE_UNSUPPORTED', line: 14 },
    ]);
  });
});
