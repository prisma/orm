import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import mongoAdapter from '@internal/adapter-mongo/control';
import { contractToMongoSchemaIR } from '@internal/family-mongo/control';
import {
  type MigrationOperationPolicy,
  planOriginOf,
} from '@internal/framework-components/control';
import type { MongoContract } from '@internal/mongo-contract';
import { mongoContract } from '@internal/mongo-contract-psl/provider';
import { mongoTestStack } from '@internal/mongo-contract-psl/test';
import { MongoMigrationPlanner, mongoTargetDescriptor } from '@internal/target-mongo/control';
import { join } from 'pathe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  fixturesDir,
  loadPrisma6Schema,
  mongoSourceContext,
  serializeMongoContract,
} from './support';

const CODECS = [mongoTargetDescriptor, mongoAdapter] as const;

const EVERY_CLASS: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'],
};

const TYPES = `
enum Level {
  low
  high
}

type Address {
  city String
}
`;

let dir: string;
let count = 0;

beforeAll(() => {
  dir = mkdtempSync(join(fixturesDir, '.ignored-fields-'));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function modelText(name: string, fields: readonly string[]): string {
  return `model ${name} {
  id String @id @default(auto()) @map("_id") @db.ObjectId
  ${fields.join('\n  ')}

  @@map("posts")
}`;
}

type Models = Readonly<Record<string, readonly string[]>>;

async function load(models: string) {
  const path = join(dir, `${++count}.prisma`);
  writeFileSync(
    path,
    [
      'datasource db {\n  provider = "mongodb"\n  url      = env("DATABASE_URL")\n}',
      TYPES,
      models,
    ].join('\n\n'),
  );
  return loadPrisma6Schema(path);
}

async function contractOf(models: Models, more = ''): Promise<MongoContract> {
  const loaded = await load(
    [...Object.entries(models).map(([name, fields]) => modelText(name, fields)), more].join('\n\n'),
  );
  if (!loaded.ok) throw new Error(JSON.stringify(loaded.failure.diagnostics));
  return read(serializeMongoContract(loaded.value));
}

const post = (...fields: readonly string[]) => contractOf({ Post: fields });

function read(json: unknown): MongoContract {
  return mongoTargetDescriptor.contractSerializer.deserializeContract(json);
}

/** The contract as 8.0.1 wrote it, without `documentShapes` and `unmappedFields`. */
function writtenBefore(contract: MongoContract): MongoContract {
  const json = JSON.parse(JSON.stringify(serializeMongoContract(contract)));
  for (const collection of Object.values(json.storage.namespaces.unbound.entries.collection)) {
    Reflect.deleteProperty(Object(collection), 'documentShapes');
  }
  for (const { storage } of Object.values<{ storage: object }>(
    json.domain.namespaces.unbound.models,
  )) {
    Reflect.deleteProperty(storage, 'unmappedFields');
  }
  return read(json);
}

function shapesOf(contract: MongoContract) {
  return contract.storage.namespaces['unbound']?.entries.collection?.['posts']?.documentShapes;
}

const hashOf = ({ storage }: MongoContract) => storage.storageHash;

/** Type changes are found only with `CODECS`. */
async function plan(
  fromContract: MongoContract,
  contract: MongoContract,
  frameworkComponents: typeof CODECS | readonly [] = [],
) {
  const result = new MongoMigrationPlanner().plan({
    spaceId: 'app',
    contract,
    schema: contractToMongoSchemaIR(fromContract),
    policy: EVERY_CLASS,
    fromContract,
    origin: planOriginOf(fromContract),
    statements: [],
    frameworkComponents,
    snapshotsImportPath: '../../snapshots',
  });
  return result.kind === 'success'
    ? {
        operations: (await Promise.all(result.plan.operations)).map(({ label }) => label),
        warnings: (result.warnings ?? []).map(({ summary }) => summary),
      }
    : { refused: result.conflicts.map(({ summary }) => summary) };
}

const NOTHING = { operations: [], warnings: [] };

describe('a field a Prisma 6 schema marks @ignore', () => {
  it.each([
    ['a scalar', 'views Int'],
    ['an optional field', 'views Int?'],
    ['a stored name', 'views Int @map("v")'],
    ['a native type', 'views String @db.ObjectId'],
    ['a list', 'views Int[]'],
    ['an enum', 'views Level'],
    ['a composite type', 'views Address?'],
    ['a list of a composite type', 'views Address[]'],
  ])('is stored as it is without @ignore: %s', async (_label, field) => {
    const [mapped, ignored] = [await post(field), await post(`${field} @ignore`)];

    expect(shapesOf(ignored)).toEqual(shapesOf(mapped));
    expect(hashOf(ignored)).toBe(hashOf(mapped));
    expect(ignored.domain.namespaces['unbound']?.models['Post']?.storage).toMatchObject({
      unmappedFields: [field.includes('@map') ? 'v' : 'views'],
    });
    expect(Object.keys(ignored.domain.namespaces['unbound']?.models['Post']?.fields ?? {})).toEqual(
      ['id'],
    );
  });

  it.each([
    ['a type Prisma 8 has no codec for', 'at DateTime? @db.Timestamp @ignore', { nullable: true }],
    [
      'a list of one',
      'at DateTime[] @db.Timestamp @ignore',
      { nullable: false, many: { elementNullable: false } },
    ],
  ])('holds any value when it has %s', async (_label, field, settings) => {
    expect(shapesOf(await post(field))?.[0]?.fields['at']).toEqual({
      ...settings,
      type: { kind: 'scalar', codecId: 'mongo/bson@1' },
    });
  });

  it.each([
    ['String', 'mongo/string@1'],
    ['String @db.String', 'mongo/string@1'],
    ['String @db.ObjectId', 'mongo/objectId@1'],
    ['Boolean', 'mongo/bool@1'],
    ['Boolean @db.Bool', 'mongo/bool@1'],
    ['Int', 'mongo/int64Number@1'],
    ['Int @db.Int', 'mongo/int32@1'],
    ['Int @db.Long', 'mongo/int64Number@1'],
    ['BigInt', 'mongo/int64@1'],
    ['BigInt @db.Long', 'mongo/int64@1'],
    ['Float', 'mongo/double@1'],
    ['Float @db.Double', 'mongo/double@1'],
    ['DateTime', 'mongo/date@1'],
    ['DateTime @db.Date', 'mongo/date@1'],
    ['Bytes', 'mongo/binary@1'],
    ['Bytes @db.BinData', 'mongo/binary@1'],
    ['Bytes @db.ObjectId', 'mongo/objectId@1'],
    ['Json', 'mongo/json@1'],
    ['Json @db.Json', 'mongo/json@1'],
    ['Decimal', 'mongo/decimal128-bignumber@1'],
    ['DateTime @db.Timestamp', 'mongo/bson@1'],
    ['Unsupported("Any")', 'mongo/bson@1'],
  ])('is recorded as the same type in every release of Prisma 8: %s', async (type, codecId) => {
    expect(shapesOf(await post(`legacy ${type} @ignore`))?.[0]?.fields['legacy']).toEqual({
      nullable: false,
      type: { kind: 'scalar', codecId },
    });
  });

  it.each([
    ['a literal default', 'views Int @default(0)'],
    ['a generated default', 'at DateTime @default(now())'],
    ['@updatedAt', 'at DateTime @updatedAt'],
  ])('is read without %s', async (_label, field) => {
    const contract = await post(`${field} @ignore`);
    expect(Object.keys(shapesOf(contract)?.[0]?.fields ?? {})).toHaveLength(2);
    expect(contract.execution).toBeUndefined();
  });

  it('stores nothing when it is a relation field', async () => {
    const contract = await contractOf(
      { Post: ['audit Audit? @ignore'] },
      `model Audit {
  id     String @id @default(auto()) @map("_id") @db.ObjectId
  postId String @db.ObjectId
  post   Post   @relation(fields: [postId], references: [id])

  @@ignore
}`,
    );
    expect(Object.keys(shapesOf(contract)?.[0]?.fields ?? {})).toEqual(['_id']);
  });
});

describe('a refused schema with an @ignore field', () => {
  const MISSING_ID = 'PSL_MISSING_ID_FIELD';

  it.each([
    ['no @id', ['legacy String[] @map("_id") @ignore'], [MISSING_ID]],
    ['@ignore on its list @id', ['id String[] @id @map("_id") @ignore'], [MISSING_ID]],
    [
      '@@id',
      ['a String', 'legacy String[] @map("_id") @ignore', '@@id([a])'],
      ['PSL.PRISMA6_MONGO_COMPOSITE_ID_UNSUPPORTED'],
    ],
    [
      'an @id stored under another name',
      ['id String @id @db.ObjectId', 'legacy String[] @map("_id") @ignore'],
      ['PSL.PRISMA6_MONGO_ID_NOT_OBJECTID'],
    ],
    [
      'an empty @@map',
      ['id String @id @default(auto()) @map("_id") @db.ObjectId', 'views Int @ignore', '@@map("")'],
      ['PSL_INVALID_ATTRIBUTE_ARGUMENT'],
    ],
  ])('gives diagnostics for a model with %s', async (_label, lines, codes) => {
    const loaded = await load(`model Post {\n  ${lines.join('\n  ')}\n}`);
    expect(loaded.ok ? [] : loaded.failure.diagnostics.map(({ code }) => code)).toEqual(codes);
  });

  it('refuses an empty @@map on a model without @ignore fields too', async () => {
    const loaded = await load(
      'model Post {\n  id String @id @default(auto()) @map("_id") @db.ObjectId\n  @@map("")\n}',
    );
    expect(loaded.ok ? [] : loaded.failure.diagnostics).toEqual([
      expect.objectContaining({
        code: 'PSL_INVALID_ATTRIBUTE_ARGUMENT',
        message: expect.stringContaining('names no collection'),
      }),
    ]);
  });

  it('keeps the mapped _id when an ignored list has the same stored name', async () => {
    const contract = await post('legacy String[] @map("_id") @ignore');
    expect(shapesOf(contract)).toEqual(shapesOf(await post()));
  });
});

describe('a plan for a model with @@ignore', () => {
  const NOTE = `model Note {
  id   String @id @default(auto()) @map("_id") @db.ObjectId
  text String
`;

  it('drops the collection when the last contract had it, and leaves it alone when neither has', async () => {
    const mapped = await contractOf({ Post: [] }, `${NOTE}}`);
    const ignored = await contractOf({ Post: [] }, `${NOTE}\n  @@ignore\n}`);

    expect(await plan(mapped, ignored)).toEqual({
      operations: ['Drop collection Note'],
      warnings: [],
    });
    expect(await plan(ignored, await contractOf({ Post: [] }, `${NOTE}\n  @@ignore\n}`))).toEqual(
      NOTHING,
    );
  });
});

describe('a plan after @ignore was added', () => {
  const origins: readonly [string, (contract: MongoContract) => MongoContract][] = [
    ['a contract 8.0.1 wrote', writtenBefore],
    ['a contract that lists its documents', (contract) => contract],
  ];

  describe.each(origins)('from %s', (_label, asOrigin) => {
    it.each([
      ['views Int', 'views Int @ignore'],
      ['views Int?', 'views Int? @ignore'],
      ['views Int @map("v")', 'views Int @map("v") @ignore'],
      ['views Level', 'views Level @ignore'],
      ['views Address[]', 'views Address[] @ignore'],
      ['views Int', 'views String @ignore'],
    ])('touches no document: %s becomes %s', async (before, after) => {
      const origin = asOrigin(await post('title String', before));
      expect(await plan(origin, await post('title String', after))).toEqual(NOTHING);
    });

    it('still renames and removes the other fields', async () => {
      const origin = asOrigin(await post('title String', 'old String', 'views Int'));
      expect(await plan(origin, await post('title String @map("t")', 'views Int @ignore'))).toEqual(
        {
          operations: [
            'Rename field title to t in collection posts',
            'Remove field old from collection posts',
          ],
          warnings: [],
        },
      );
    });

    it('touches no document when one of two models in a collection ignores the field', async () => {
      const models = (views: string) => ({
        Post: ['title String', views],
        Note: ['text String', 'views Int'],
      });
      expect(
        await plan(
          asOrigin(await contractOf(models('views Int'))),
          await contractOf(models('views Int @ignore')),
        ),
      ).toEqual(NOTHING);
    });

    describe('touches no document when another model of the collection has exactly the mapped fields', () => {
      it.each<[string, Models, Models]>([
        [
          'the field gets @ignore',
          { Post: ['title String', 'views Int'], Note: ['title String'] },
          { Post: ['title String', 'views Int @ignore'], Note: ['title String'] },
        ],
        [
          'the entry with exactly the mapped fields holds an ignored field of the other model',
          { Post: ['title String', 'views Int'], Note: ['title String'] },
          { Post: ['title String', 'views Int @ignore'], Note: ['title String @ignore'] },
        ],
      ])('%s', async (_case, before, after) => {
        expect(await plan(asOrigin(await contractOf(before)), await contractOf(after))).toEqual(
          NOTHING,
        );
      });
    });

    it.each(['views Int @ignore', 'views Int'])(
      'is refused when one of two alike models drops the field that the other ignores, from %s',
      async (before) => {
        const origin = asOrigin(
          await contractOf({
            Post: ['title String', 'views Int'],
            Draft: ['title String', before],
          }),
        );
        const contract = await contractOf({
          Post: ['title String'],
          Draft: ['title String', 'views Int @ignore'],
        });
        expect(await plan(origin, contract)).toEqual({
          refused: [
            'Cannot remove field "views" of model "Post" from collection "posts": model "Draft" stores it in the same collection',
          ],
        });
      },
    );

    it.each([
      ['renames a field', 'views Int @map("v")', 'Rename field views to v in collection posts'],
      ['changes the type of one', 'views String', 'Cast field views in collection posts'],
    ])(
      'still %s that only a third model maps when no model ignores it',
      async (_case, views, label) => {
        const models = (field: string): Models => ({
          Post: ['title String'],
          Note: ['title String'],
          Page: ['title String', field],
        });
        expect(
          await plan(
            asOrigin(await contractOf(models('views Int'))),
            await contractOf(models(views)),
            CODECS,
          ),
        ).toMatchObject({ operations: [expect.stringContaining(label)] });
      },
    );

    it.each([
      ['renames the field', 'views Int @map("v")'],
      ['changes its type', 'views String'],
    ])(
      'is refused when a third model of a collection with two alike models %s',
      async (_case, views) => {
        const models = (field: string): Models => ({
          Post: ['title String', 'views Int @ignore'],
          Note: ['title String'],
          Page: ['title String', field],
        });
        expect(
          await plan(
            asOrigin(await contractOf(models('views Int'))),
            await contractOf(models(views)),
            CODECS,
          ),
        ).toEqual({ refused: [expect.stringContaining('"Post"')] });
      },
    );

    it('is refused when one model loses a field that another ignores in the same collection', async () => {
      const origin = asOrigin(
        await contractOf({
          Post: ['title String', 'views Int'],
          Note: ['text String', 'views Int'],
        }),
      );
      const contract = await contractOf({
        Post: ['title String'],
        Note: ['text String', 'views Int @ignore'],
      });
      expect(await plan(origin, contract)).toEqual({
        refused: [
          'Cannot remove field "views" of model "Post" from collection "posts": model "Note" stores it in the same collection',
        ],
      });
    });

    it('is refused when a rename would take the values of the ignored field', async () => {
      const origin = asOrigin(await post('views Int'));
      const contract = await post('views Int @map("v")', 'old Int @map("views") @ignore');
      expect(await plan(origin, contract)).toEqual({
        refused: [
          expect.stringContaining(
            'the destination still stores "views", a field the contract source marks @ignore',
          ),
        ],
      });
    });
  });

  it('treats the field as existing when @ignore is removed beside another change', async () => {
    const origin = await post('title String', 'views Int @ignore');
    expect(await plan(origin, await post('title String', 'views Int', 'note String?'))).toEqual(
      NOTHING,
    );
  });

  it('removes nothing at the move to a Prisma 8 schema without the field, and adds the validator that checks the documents', async () => {
    const path = join(dir, 'moved.prisma');
    writeFileSync(
      path,
      `// use prisma-8

model Post {
  id    ObjectId @id @map("_id")
  title String

  @@map("posts")
}
`,
    );
    const moved = await mongoContract(path, mongoTestStack).source.load(mongoSourceContext([path]));
    if (!moved.ok) throw new Error(JSON.stringify(moved.failure.diagnostics));
    const origin = await post('title String', 'views Int @ignore');

    expect(await plan(origin, read(serializeMongoContract(moved.value)))).toEqual({
      operations: ['Add validator on posts'],
      warnings: [],
    });
  });
});
