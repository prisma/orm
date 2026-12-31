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

/** The contract as 8.0.1 wrote it, without `documentShapes`. */
function writtenBefore(contract: MongoContract): MongoContract {
  const json = JSON.parse(JSON.stringify(serializeMongoContract(contract)));
  for (const collection of Object.values(json.storage.namespaces.unbound.entries.collection)) {
    Reflect.deleteProperty(Object(collection), 'documentShapes');
  }
  return read(json);
}

function shapesOf(contract: MongoContract) {
  return contract.storage.namespaces['unbound']?.entries.collection?.['posts']?.documentShapes;
}

const hashOf = ({ storage }: MongoContract) => storage.storageHash;

async function plan(fromContract: MongoContract, contract: MongoContract) {
  const result = new MongoMigrationPlanner().plan({
    spaceId: 'app',
    contract,
    schema: contractToMongoSchemaIR(fromContract),
    policy: EVERY_CLASS,
    fromContract,
    origin: planOriginOf(fromContract),
    statements: [],
    frameworkComponents: CODECS,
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
      type: { kind: 'scalar', codecId: 'mongo/bson@1', dataType: 'mongo/bson' },
    });
  });

  it.each([
    ['String', 'mongo/string@1', 'mongo/string'],
    ['String @db.String', 'mongo/string@1', 'mongo/string'],
    ['String @db.ObjectId', 'mongo/objectId@1', 'mongo/objectid'],
    ['Boolean', 'mongo/bool@1', 'mongo/bool'],
    ['Boolean @db.Bool', 'mongo/bool@1', 'mongo/bool'],
    ['Int', 'mongo/int64Number@1', 'mongo/int64'],
    ['Int @db.Int', 'mongo/int32@1', 'mongo/int32'],
    ['Int @db.Long', 'mongo/int64Number@1', 'mongo/int64'],
    ['BigInt', 'mongo/int64@1', 'mongo/int64'],
    ['BigInt @db.Long', 'mongo/int64@1', 'mongo/int64'],
    ['Float', 'mongo/double@1', 'mongo/double'],
    ['Float @db.Double', 'mongo/double@1', 'mongo/double'],
    ['DateTime', 'mongo/date@1', 'mongo/date'],
    ['DateTime @db.Date', 'mongo/date@1', 'mongo/date'],
    ['DateTime @db.Timestamp', 'mongo/bson@1', 'mongo/bson'],
    ['Bytes', 'mongo/binary@1', 'mongo/binary'],
    ['Bytes @db.BinData', 'mongo/binary@1', 'mongo/binary'],
    ['Bytes @db.ObjectId', 'mongo/objectId@1', 'mongo/objectid'],
    ['Json', 'mongo/json@1', 'mongo/json'],
    ['Json @db.Json', 'mongo/json@1', 'mongo/json'],
    ['Unsupported("Any")', 'mongo/bson@1', 'mongo/bson'],
  ])(
    'is recorded as the same type in every release of Prisma 8, for each type Prisma 6 accepts: %s',
    async (type, codecId, dataType) => {
      expect(shapesOf(await post(`legacy ${type} @ignore`))?.[0]?.fields['legacy']).toEqual({
        nullable: false,
        type: { kind: 'scalar', codecId, dataType },
      });
    },
  );

  it.each([
    ['legacy Strng @ignore', 'PSL.PRISMA6_MONGO_UNSUPPORTED_TYPE'],
    ['legacy String @db.Uuid @ignore', 'PSL.PRISMA6_MONGO_NATIVE_TYPE_UNSUPPORTED'],
  ])('is refused with a type Prisma 6 does not have: %s', async (field, code) => {
    const loaded = await load(modelText('Post', [field]));
    expect(loaded.ok ? [] : loaded.failure.diagnostics).toEqual([
      expect.objectContaining({ code }),
    ]);
  });

  it('is refused in a collection of two models, which Prisma 6 refuses too', async () => {
    const loaded = await load(
      [modelText('Post', ['views Int @map("v") @ignore']), modelText('Note', ['v Int'])].join(
        '\n\n',
      ),
    );
    expect(loaded.ok ? [] : loaded.failure.diagnostics).toEqual([
      expect.objectContaining({
        code: 'PSL.PRISMA6_MONGO_IGNORED_FIELD_IN_SHARED_COLLECTION',
        message:
          'Field "Post.views" is marked @ignore, but model "Note" is stored in the same collection, "posts", so Prisma 8 can\'t tell which documents hold the field. Prisma 6 refuses two models stored in one collection. Give each model its own collection with @@map.',
        span: expect.anything(),
      }),
    ]);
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

describe('an _id beside an @ignore field', () => {
  it('stays the mapped one when the ignored field has the same stored name', async () => {
    const contract = await post('legacy String[] @map("_id") @ignore');
    expect(shapesOf(contract)).toEqual(shapesOf(await post()));
  });

  it('is the ObjectId that MongoDB adds when the id itself is ignored', async () => {
    const loaded = await load(`model Post {
  id String @id @default(auto()) @map("_id") @db.ObjectId @ignore

  @@map("posts")
}`);
    if (!loaded.ok) throw new Error(JSON.stringify(loaded.failure.diagnostics));
    expect(shapesOf(read(serializeMongoContract(loaded.value)))).toEqual(shapesOf(await post()));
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

    it('is refused when a rename would take the values of the ignored field', async () => {
      const origin = asOrigin(await post('views Int'));
      const contract = await post('views Int @map("v")', 'old Int @map("views") @ignore');
      expect(await plan(origin, contract)).toEqual({
        refused: [
          expect.stringContaining(
            'the new contract also stores "views", in a field marked @ignore',
          ),
        ],
      });
    });

    it('keeps or moves the values in the two ways that the refusal names', async () => {
      const origin = asOrigin(await post('views Int'));
      const keeps = await post('count Int? @map("v")', 'old Int @map("views") @ignore');
      const moves = await post('views Int @map("v")');

      expect(await plan(origin, keeps)).toEqual(NOTHING);
      expect(await plan(origin, moves)).toEqual({
        operations: ['Rename field views to v in collection posts'],
        warnings: [],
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
