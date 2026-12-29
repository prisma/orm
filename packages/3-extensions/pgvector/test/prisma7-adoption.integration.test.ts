/**
 * A database a Prisma 7 project made: rows, an `Unsupported("vector(3)")` column and an HNSW index added by raw SQL, because Prisma 7 cannot declare one. The `prisma` commands run in process against it, first on the Prisma 7 schema and then on the schema `contract infer` writes, as the "Prisma 7 projects" section of the README describes.
 */

import postgresDriverDescriptor from '@internal/driver-postgres/control';
import { prisma7Schema } from '@internal/postgres/config';
import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import { contractFromJson } from '@internal/postgres/static';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pgvectorPack from '../src/exports/pack';
import pgvectorRuntime from '../src/exports/runtime';
import { createProject } from './helpers/project';
import { indexesUsedWithoutSeqScan } from './helpers/vector-database';

const requiredCapabilities = [...postgres18, ...postgresDriver];

const prisma7SchemaText = `
generator client {
  provider        = "prisma-client"
  previewFeatures = ["postgresqlExtensions"]
}

datasource db {
  provider   = "postgresql"
  extensions = [vector]
}

model Document {
  id        Int                      @id
  title     String
  embedding Unsupported("vector(3)")
}
`;

const inferredIndex = '@@index([embedding], map: "Document_embedding_idx", type: "hnsw")';
const expressionIndex =
  '@@index(expression: sql`"embedding" vector_cosine_ops`, type: "hnsw", name: "document_embedding")';

/** The types of the adopted contract. The client itself is built from the contract the commands emit. */
const documentContract = defineContract(
  { requiredCapabilities, extensions: { pgvector: pgvectorPack } },
  ({ field, model, type }) => ({
    entities: [extension('vector')],
    models: {
      Document: model('Document', {
        fields: {
          id: field.column(type.Int()).id(),
          title: field.column(type.String()),
          embedding: field.column(type.pgvector.Vector(3)),
        },
      }).sql({ table: 'Document' }),
    },
  }),
);

describe('adopting a Prisma 7 database with a vector column and a hand-made HNSW index', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let project: Awaited<ReturnType<typeof createProject>>;

  beforeEach(async () => {
    database = await createDevDatabase();
    await withClient(database.connectionString, async (client) => {
      await client.query('CREATE EXTENSION vector');
      await client.query(
        'CREATE TABLE "Document" ("id" INTEGER NOT NULL, "title" TEXT NOT NULL, "embedding" vector(3) NOT NULL, CONSTRAINT "Document_pkey" PRIMARY KEY ("id"))',
      );
      await client.query(
        `INSERT INTO "Document" SELECT n, 'document ' || n, ('[' || cos(n) || ',' || sin(n) || ',' || (n % 7) || ']')::vector FROM generate_series(1, 200) AS n`,
      );
      await client.query(
        'CREATE INDEX "Document_embedding_idx" ON "Document" USING hnsw ("embedding" vector_cosine_ops)',
      );
    });
    project = await createProject(database.connectionString);
    await project.write('schema.prisma', prisma7SchemaText);
    project.useContract(prisma7Schema('./schema.prisma', { requiredCapabilities }));
    await project.runOk('contract', 'emit');
    await project.runOk('db', 'sign');
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    await project?.remove();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  async function databaseState() {
    return withClient(database.connectionString, async (client) => {
      const indexes = await client.query<{ indexdef: string }>(
        `SELECT indexdef FROM pg_indexes WHERE tablename = 'Document' AND indexname <> 'Document_pkey' ORDER BY indexname`,
      );
      const rows = await client.query<{ digest: string }>(
        `SELECT count(*) || ' ' || md5(string_agg(d::text, ',' ORDER BY id)) AS digest FROM "Document" AS d`,
      );
      return { indexes: indexes.rows.map((row) => row.indexdef), rows: rows.rows[0]?.digest };
    });
  }

  const handMadeIndex =
    'CREATE INDEX "Document_embedding_idx" ON public."Document" USING hnsw (embedding vector_cosine_ops)';

  it('keeps the vector column with no field on the Prisma 7 schema, where only db verify --strict reports the index', async () => {
    const contract = JSON.parse(await project.read('contract.json'));
    const verify = await project.run('db', 'verify');
    const strict = await project.run('db', 'verify', '--strict');
    const plan = await project.runOk('migration', 'plan', '--name', 'baseline');

    expect({
      column: contract.storage.namespaces.public.entries.table.Document.columns.embedding,
      fields: Object.keys(contract.domain.namespaces.public.models.Document.fields),
      verify: verify.exitCode,
      strict,
      planNamesTheIndex: plan.includes('Document_embedding_idx'),
    }).toEqual({
      column: expect.objectContaining({ typeParams: { sql: 'vector(3)' } }),
      fields: ['id', 'title'],
      verify: 0,
      strict: { exitCode: 4, output: expect.stringContaining('Document_embedding_idx') },
      planNamesTheIndex: false,
    });
  });

  it('drops the index with db update on the Prisma 7 schema, which the dry run lists, and keeps the rows', async () => {
    const before = await databaseState();
    const dryRun = await project.runOk('db', 'update', '--dry-run');
    const afterDryRun = await databaseState();
    await project.runOk('db', 'update');

    expect({ dryRun, before, afterDryRun, after: await databaseState() }).toEqual({
      dryRun: expect.stringContaining('DROP INDEX "public"."Document_embedding_idx"'),
      before: { indexes: [handMadeIndex], rows: expect.stringMatching(/^200 /) },
      afterDryRun: before,
      after: { indexes: [], rows: before.rows },
    });
  });

  async function inferSchema(): Promise<string> {
    project.useContract({ path: './contract.prisma', requiredCapabilities });
    await project.runOk(
      'contract',
      'infer',
      '--output',
      'contract.prisma',
      '--confirm',
      'contract.prisma',
    );
    return project.read('contract.prisma');
  }

  async function useExpressionIndex(inferred: string, index = expressionIndex) {
    expect(inferred).toContain(inferredIndex);
    await project.write('contract.prisma', inferred.replace(inferredIndex, index));
    await project.runOk('contract', 'emit');
  }

  /** The ids of the operations `db update --dry-run` lists. */
  async function plannedByUpdate(): Promise<readonly string[]> {
    const { result } = JSON.parse(await project.runOk('db', 'update', '--dry-run', '--json'));
    return result.operations.map((operation: { readonly id: string }) => operation.id);
  }

  /** Applies the project's migrations to an empty database. */
  async function migrateNewDatabase() {
    const empty = await createDevDatabase();
    try {
      return await project.run('db', 'migrate', '--db', empty.connectionString);
    } finally {
      await empty.close();
    }
  }

  const expressionIndexDefinition = expect.stringMatching(
    /^CREATE INDEX document_embedding_[0-9a-f]{8} ON public\."Document" USING hnsw \(embedding vector_cosine_ops\)$/,
  );

  it('moves to the inferred schema and the expression form with db update, which lists the index it drops, and _nearest uses the new index', async () => {
    const before = await databaseState();
    const inferred = await inferSchema();
    await useExpressionIndex(inferred);
    const operations = await plannedByUpdate();
    const afterDryRun = await databaseState();
    await project.runOk('db', 'update');
    await project.runOk('db', 'verify', '--strict');
    await project.runOk('migration', 'plan', '--name', 'baseline');
    await project.runOk('db', 'migrate');

    expect({
      inferred,
      operations,
      afterDryRun,
      afterUpdate: await databaseState(),
      newDatabase: await migrateNewDatabase(),
    }).toEqual({
      inferred: expect.stringMatching(/embedding +pgvector\.Vector\(3\)/),
      operations: [
        expect.stringMatching(/Document_embedding_idx/),
        expect.stringMatching(/document_embedding_[0-9a-f]{8}/),
      ],
      afterDryRun: before,
      afterUpdate: { indexes: [expressionIndexDefinition], rows: before.rows },
      newDatabase: expect.objectContaining({ exitCode: 0 }),
    });

    const db = postgres({
      contract: contractFromJson<typeof documentContract>(
        JSON.parse(await project.read('contract.json')),
      ),
      url: database.connectionString,
      extensions: [pgvectorRuntime],
    });
    const nearest = db.orm.public.Document.using.embedding_nearest([1, 0, 0]).select('id').limit(3);
    const query = db.toSql(nearest.prepared.all().plan);
    const rows = await nearest.all();
    await db.close();
    const driver = await postgresDriverDescriptor.create(database.connectionString);
    const indexes = await indexesUsedWithoutSeqScan(driver, query);
    await driver.close();

    expect({ found: rows.length, indexes }).toEqual({
      found: 3,
      indexes: [expect.stringMatching(/^document_embedding_[0-9a-f]{8}$/)],
    });
  });

  it('plans a working baseline after db update --db --advance-ref db, since --db alone leaves the db ref', async () => {
    const ref = () => project.read('migrations/app/refs/db.json');
    await useExpressionIndex(await inferSchema());
    const signed = await ref();
    await project.runOk('db', 'update', '--db', database.connectionString);
    const afterDbFlag = await ref();
    await project.runOk('db', 'update', '--db', database.connectionString, '--advance-ref', 'db');
    const afterAdvanceRef = await ref();
    await project.runOk('migration', 'plan', '--name', 'baseline');

    expect(afterDbFlag).toBe(signed);
    expect(afterAdvanceRef).not.toBe(signed);
    expect(await migrateNewDatabase()).toMatchObject({ exitCode: 0 });
  });

  it('plans a working baseline after db update when the inferred contract was signed first', async () => {
    const inferred = await inferSchema();
    await project.runOk('contract', 'emit');
    await project.runOk('db', 'sign');
    await useExpressionIndex(inferred);
    await project.runOk('db', 'update');
    await project.runOk('migration', 'plan', '--name', 'baseline');

    expect(await migrateNewDatabase()).toMatchObject({ exitCode: 0 });
  });

  describe('when Prisma created the index', () => {
    let inferred: string;
    let adopted: string;

    beforeEach(async () => {
      await useExpressionIndex(await inferSchema());
      await project.runOk('db', 'update');
      inferred = await inferSchema();
      adopted = inferred.replace(
        /@@index\(\[embedding\], map: "document_embedding_[0-9a-f]{8}", type: "hnsw"\)/,
        expressionIndex,
      );
      expect(adopted).not.toBe(inferred);
      await project.runOk('contract', 'emit');
    }, timeouts.spinUpPpgDev);

    it('plans nothing for the expression form with the same name, and a working baseline after db sign', async () => {
      await project.write('contract.prisma', adopted);
      await project.runOk('contract', 'emit');
      const operations = await plannedByUpdate();
      await project.runOk('db', 'sign');
      await project.runOk('migration', 'plan', '--name', 'baseline');

      expect({ operations, newDatabase: await migrateNewDatabase() }).toEqual({
        operations: [],
        newDatabase: expect.objectContaining({ exitCode: 0 }),
      });
    });

    it('today plans a baseline that cannot build a new database when the inferred contract is signed first', async () => {
      await project.runOk('db', 'sign');
      await project.write('contract.prisma', adopted);
      await project.runOk('contract', 'emit');
      await project.run('migration', 'plan', '--name', 'baseline');

      expect(await migrateNewDatabase()).toEqual({
        exitCode: expect.not.toBeOneOf([0]),
        output: expect.stringContaining('has no default operator class for access method "hnsw"'),
      });
    });
  });

  async function createNewIndexConcurrently() {
    const dryRun = await project.runOk('db', 'update', '--dry-run');
    const name = dryRun.match(/document_embedding_[0-9a-f]{8}/)?.[0];
    await withClient(database.connectionString, (client) =>
      client.query(
        `CREATE INDEX CONCURRENTLY "${name}" ON "Document" USING hnsw ("embedding" vector_cosine_ops)`,
      ),
    );
  }

  /** Renames the hand-made index to the name Prisma gives the declared one. */
  async function renameOldIndex(from = 'Document_embedding_idx'): Promise<string> {
    const { indexes } = JSON.parse(await project.read('contract.json')).storage.namespaces.public
      .entries.table.Document;
    await withClient(database.connectionString, (client) =>
      client.query(`ALTER INDEX "public"."${from}" RENAME TO "${indexes[0].name}"`),
    );
    return indexes[0].name;
  }

  async function dropOldIndexConcurrently() {
    await withClient(database.connectionString, (client) =>
      client.query('DROP INDEX CONCURRENTLY "Document_embedding_idx"'),
    );
  }

  /** Which file each index is stored in, which changes when the index is built again. */
  async function indexFiles() {
    return withClient(database.connectionString, async (client) => {
      const { rows } = await client.query<{ relname: string; relfilenode: number }>(
        `SELECT relname, relfilenode FROM pg_class WHERE relkind IN ('i', 'r') AND relname ILIKE 'document%' ORDER BY relname`,
      );
      return rows;
    });
  }

  describe('through migrations, from a baseline of the Prisma 7 contract', () => {
    beforeEach(async () => {
      await project.runOk('migration', 'plan', '--name', 'baseline');
      await project.runOk('db', 'migrate');
    }, timeouts.spinUpPpgDev);

    const planTypedEmbedding = () =>
      project.runOk('migration', 'plan', '--name', 'typed-embedding');

    it('adds the new index, leaves the old one and the table as they are, and builds a new database', async () => {
      const before = await databaseState();
      const filesBefore = await indexFiles();
      await useExpressionIndex(await inferSchema());
      await planTypedEmbedding();
      await project.runOk('db', 'migrate');
      const afterMigrate = await databaseState();
      const filesAfter = await indexFiles();
      await dropOldIndexConcurrently();
      await project.runOk('db', 'verify', '--strict');

      expect(afterMigrate).toEqual({
        indexes: [handMadeIndex, expressionIndexDefinition],
        rows: before.rows,
      });
      expect(filesAfter).toEqual(expect.arrayContaining([...filesBefore]));
      expect(await migrateNewDatabase()).toMatchObject({ exitCode: 0 });
    });

    it('keeps the index as it is when it was renamed first', async () => {
      const before = await databaseState();
      await useExpressionIndex(await inferSchema());
      await planTypedEmbedding();
      await renameOldIndex();
      const filesBefore = await indexFiles();
      await project.runOk('db', 'migrate');
      await project.runOk('db', 'verify', '--strict');

      expect(await indexFiles()).toEqual(filesBefore);
      expect(await databaseState()).toEqual({
        indexes: [expressionIndexDefinition],
        rows: before.rows,
      });
    });

    it('still verifies against the Prisma 7 contract when the index was renamed before the migration is applied', async () => {
      await useExpressionIndex(await inferSchema());
      await planTypedEmbedding();
      await renameOldIndex();
      project.useContract(prisma7Schema('./schema.prisma', { requiredCapabilities }));
      await project.runOk('contract', 'emit');

      expect(await project.run('db', 'verify')).toMatchObject({ exitCode: 0 });
    });

    it('is refused by db migrate when the renamed index has other options than the contract, and applies once the line is corrected and planned again', async () => {
      const inferred = await inferSchema();
      await useExpressionIndex(
        inferred,
        expressionIndex.replace('type: "hnsw"', 'type: "hnsw", options: { m: "8" }'),
      );
      const plan = await planTypedEmbedding();
      const refusedName = await renameOldIndex();
      const before = await databaseState();

      expect({ plan, migrate: await project.run('db', 'migrate') }).toEqual({
        plan: expect.stringContaining(`("embedding" vector_cosine_ops) WITH ("m" = '8')`),
        migrate: { exitCode: 2, output: expect.stringContaining('MIGRATION.SCHEMA_VERIFY_FAILED') },
      });
      expect(await databaseState()).toEqual(before);

      await useExpressionIndex(inferred);
      await project.removeFolder(await project.migrationFolder('typed_embedding'));
      await planTypedEmbedding();
      const correctedName = await renameOldIndex(refusedName);
      await project.runOk('db', 'migrate');
      await project.runOk('db', 'verify', '--strict');
      expect(correctedName).not.toBe(refusedName);
    });

    it('is not reported by db verify --strict when the renamed index has another operator class than the contract', async () => {
      await useExpressionIndex(
        await inferSchema(),
        expressionIndex.replace('vector_cosine_ops', 'vector_l2_ops'),
      );
      const plan = await planTypedEmbedding();
      await renameOldIndex();
      await project.runOk('db', 'migrate');
      await project.runOk('db', 'verify', '--strict');

      expect(plan).toContain('("embedding" vector_l2_ops)');
      expect((await databaseState()).indexes).toEqual([expressionIndexDefinition]);
    });

    it('applies where the database forbids data loss, since the plan does not convert the column', async () => {
      await project.runOk('migration', 'ref', 'set', 'production', 'db');
      await project.runOk(
        ...['migration', 'ref', 'policy', 'set', 'production'],
        ...['--change', 'migrate', '--data-loss', 'forbidden'],
      );
      await project.runOk('db', 'migrate', '--to', 'production', '--permit-policy-change');
      const status = await project.runOk('migration', 'status', '--db', database.connectionString);
      expect(status).toMatch(/data protection:\s+data-loss-forbidden/);
      await useExpressionIndex(await inferSchema());
      await planTypedEmbedding();
      await renameOldIndex();
      await project.runOk('db', 'migrate');
      await project.runOk('db', 'verify', '--strict');

      expect(await migrateNewDatabase()).toMatchObject({ exitCode: 0 });
    });

    it('does not build the new index again when it was created first', async () => {
      await useExpressionIndex(await inferSchema());
      await planTypedEmbedding();
      await createNewIndexConcurrently();
      const filesBefore = await indexFiles();
      await project.runOk('db', 'migrate');

      expect(await indexFiles()).toEqual(filesBefore);
    });

    it('continues after the inferred contract was signed too early, once the Prisma 7 contract is signed again', async () => {
      const inferred = await inferSchema();
      await project.runOk('contract', 'emit');
      await project.runOk('db', 'sign');
      project.useContract(prisma7Schema('./schema.prisma', { requiredCapabilities }));
      await project.runOk('contract', 'emit');
      await project.runOk('db', 'sign');
      project.useContract({ path: './contract.prisma', requiredCapabilities });
      await useExpressionIndex(inferred);
      await planTypedEmbedding();
      await project.runOk('db', 'migrate');

      expect((await databaseState()).indexes).toEqual([handMadeIndex, expressionIndexDefinition]);
    });
  });

  it('is signed with nothing rebuilt once the index was renamed, unless the database permits only migrations', async () => {
    const before = await databaseState();
    await useExpressionIndex(await inferSchema());
    await renameOldIndex();
    const filesBefore = await indexFiles();
    const planned = await plannedByUpdate();
    await project.runOk('db', 'sign');
    await project.runOk('db', 'verify', '--strict');
    await project.runOk('migration', 'plan', '--name', 'baseline');
    const newDatabase = await migrateNewDatabase();
    await project.runOk('migration', 'ref', 'set', 'production', 'db');
    await project.runOk('migration', 'ref', 'policy', 'set', 'production', '--change', 'migrate');
    await project.runOk('db', 'migrate', '--to', 'production', '--permit-policy-change');

    expect({ planned, newDatabase, after: await databaseState() }).toEqual({
      planned: [],
      newDatabase: expect.objectContaining({ exitCode: 0 }),
      after: { indexes: [expressionIndexDefinition], rows: before.rows },
    });
    expect(await indexFiles()).toEqual(filesBefore);
    expect(await project.run('db', 'sign')).toEqual({
      exitCode: 2,
      output: expect.stringContaining('MIGRATION.CHANGE_POLICY_FORBIDS'),
    });
  });

  it('is signed without db update once the new index was created and the old one dropped by hand', async () => {
    await useExpressionIndex(await inferSchema());
    const tooEarly = await project.run('db', 'sign');
    await createNewIndexConcurrently();
    const planned = await plannedByUpdate();
    await dropOldIndexConcurrently();
    await project.runOk('db', 'sign');
    await project.runOk('migration', 'plan', '--name', 'baseline');
    await project.runOk('db', 'migrate');
    await project.runOk('db', 'verify', '--strict');

    expect({ tooEarly: tooEarly.exitCode, planned }).toEqual({
      tooEarly: 2,
      planned: [expect.stringContaining('Document_embedding_idx')],
    });
    expect(await migrateNewDatabase()).toMatchObject({ exitCode: 0 });
  });

  it('is refused by db migrate while it is signed with the Prisma 7 contract and the baseline came from db update elsewhere', async () => {
    await useExpressionIndex(await inferSchema());
    const development = await createDevDatabase();
    try {
      await project.runOk(
        'db',
        'init',
        '--db',
        development.connectionString,
        '--advance-ref',
        'db',
      );
    } finally {
      await development.close();
    }
    await project.runOk('migration', 'plan', '--name', 'baseline');

    expect(await project.run('db', 'migrate')).toEqual({
      exitCode: 2,
      output: expect.stringContaining('MIGRATION.SIGNATURE_NOT_IN_GRAPH'),
    });
  });

  it('is refused by contract print on the Prisma 7 schema, because the column has no field', async () => {
    expect(await project.run('contract', 'print')).toEqual({
      exitCode: 2,
      output: expect.stringContaining('CONTRACT.PRINT_UNSUPPORTED'),
    });
  });

  it('leaves the column alone when migration plan starts from the Prisma 7 contract, since it stays vector(3)', async () => {
    await useExpressionIndex(await inferSchema());
    await project.runOk('migration', 'plan', '--name', 'vector-index');
    const folder = await project.migrationFolder('vector_index');
    const operations: readonly { readonly id: string; readonly operationClass: string }[] =
      JSON.parse(await project.read(`${folder}/ops.json`));

    expect(operations.map(({ id, operationClass }) => ({ id, operationClass }))).toEqual([
      { id: 'setExtensionSchema.vector', operationClass: 'widening' },
      {
        id: expect.stringMatching(/document_embedding_[0-9a-f]{8}/),
        operationClass: 'additive',
      },
    ]);
  });

  it('is refused by db sign and db verify while the type is written without its dimension, as Prisma 7 db pull writes it', async () => {
    await project.write('schema.prisma', prisma7SchemaText.replace('"vector(3)"', '"vector"'));
    await project.runOk('contract', 'emit');
    const namesBothTexts = {
      exitCode: expect.not.toBeOneOf([0]),
      output: expect.stringContaining(
        'The column type is "vector", but the database reports "vector(3)"',
      ),
    };

    expect({
      sign: await project.run('db', 'sign'),
      verify: await project.run('db', 'verify', '--schema-only'),
    }).toEqual({ sign: namesBothTexts, verify: namesBothTexts });
  });

  it('leaves the db ref when it is signed with --no-advance-ref, and sets it with a plain db sign', async () => {
    const ref = () => project.read('migrations/app/refs/db.json');
    await useExpressionIndex(await inferSchema());
    await renameOldIndex();
    const before = await ref();
    await project.runOk('db', 'sign', '--db', database.connectionString, '--no-advance-ref');
    const afterOther = await ref();
    await project.runOk('db', 'sign');

    expect(afterOther).toBe(before);
    expect(await ref()).not.toBe(before);
  });

  it('is told apart from an index of the same name in another schema by naming the schema', async () => {
    await useExpressionIndex(await inferSchema());
    const [declared] = JSON.parse(await project.read('contract.json')).storage.namespaces.public
      .entries.table.Document.indexes;
    const lookup = `SELECT schemaname, indexdef FROM pg_indexes WHERE indexname = 'Document_embedding_idx'`;
    const seen = await withClient(database.connectionString, async (client) => {
      await client.query('CREATE SCHEMA archive');
      await client.query('CREATE TABLE archive."Document" (embedding vector(3))');
      await client.query(
        'CREATE INDEX "Document_embedding_idx" ON archive."Document" USING hnsw (embedding vector_l2_ops)',
      );
      await client.query('SET search_path = archive, public');
      const anywhere = await client.query(lookup);
      const inPublic = await client.query(`${lookup} AND schemaname = 'public'`);
      await client.query(
        `ALTER INDEX "public"."Document_embedding_idx" RENAME TO "${declared.name}"`,
      );
      const left = await client.query(lookup);
      return { anywhere: anywhere.rows.length, inPublic: inPublic.rows, left: left.rows };
    });

    expect(seen).toEqual({
      anywhere: 2,
      inPublic: [{ schemaname: 'public', indexdef: handMadeIndex }],
      left: [{ schemaname: 'archive', indexdef: expect.stringContaining('vector_l2_ops') }],
    });
    expect(await plannedByUpdate()).toEqual([]);
  });

  it('is reported by db verify between the rename and the migration when the signed contract records the old name', async () => {
    const inferred = await inferSchema();
    await project.runOk('contract', 'emit');
    await project.runOk('db', 'sign');
    await useExpressionIndex(inferred);
    await project.runOk('migration', 'plan', '--name', 'vector-index');
    await renameOldIndex();
    await project.write('contract.prisma', inferred);
    await project.runOk('contract', 'emit');

    expect(await project.run('db', 'verify')).toEqual({
      exitCode: 4,
      output: expect.stringContaining('Document_embedding_idx'),
    });
  });

  it('neither drops nor builds the index when a planned migration does both and the index was renamed first', async () => {
    const inferred = await inferSchema();
    await project.runOk('contract', 'emit');
    await project.runOk('db', 'sign');
    await useExpressionIndex(inferred);
    await project.runOk('migration', 'plan', '--name', 'vector-index');
    await renameOldIndex();
    const filesBefore = await indexFiles();
    await project.runOk('db', 'migrate');

    expect(await indexFiles()).toEqual(filesBefore);
  });

  it('plans the drop of the old index when the inferred contract is signed first, with migrations that today cannot build a new database', async () => {
    const before = await databaseState();
    const inferred = await inferSchema();
    await project.runOk('contract', 'emit');
    await project.runOk('db', 'sign');
    await useExpressionIndex(inferred);
    const plan = await project.runOk('migration', 'plan', '--name', 'vector-index');
    await project.runOk('db', 'migrate');

    expect({
      plan,
      after: await databaseState(),
      newDatabase: await migrateNewDatabase(),
    }).toEqual({
      plan: expect.stringContaining('DROP INDEX "public"."Document_embedding_idx"'),
      after: { indexes: [expressionIndexDefinition], rows: before.rows },
      newDatabase: {
        exitCode: expect.not.toBeOneOf([0]),
        output: expect.stringContaining('has no default operator class for access method "hnsw"'),
      },
    });
  });
});
