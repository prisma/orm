import { createDevDatabase, withClient } from '@repo/test-utils';
import { BSON, type Document, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

/** `sample.json`, which each sample brings with it, because a later sample may hold something else. */
export interface Sample {
  readonly roles: readonly string[];
  /** The ref the project deploys to. A project without one has no migration files. */
  readonly deployTo?: string;
  readonly holds: {
    readonly contracts: number;
    readonly migrations: number;
    /** The `ops.source.json` files. 8.0.1 wrote none. */
    readonly opsSources?: number;
    readonly refs: number;
  };
}

export interface LedgerEntry {
  readonly spaceId: string;
  readonly dirName: string;
  readonly migrationHash: string;
  /** Absent where the ledger records that the database had no contract before. */
  readonly from?: string;
  readonly to: string;
  readonly appliedAt: string;
}

type Row = Record<string, unknown>;

/** Prisma's own records of the application and its extensions, by table or collection. */
type Records = Readonly<Record<string, readonly Row[]>>;

export interface TestDatabase {
  readonly url: string;
  close(): Promise<void>;
}

export interface RestoredDatabase extends TestDatabase {
  readonly savedRecords: Records;
  /** Read at the time of the call. */
  records(): Promise<Records>;
  readonly savedLedger: readonly LedgerEntry[];
  /** The hashes of the contracts the database keeps, on a target that keeps them. */
  readonly storedContracts: readonly string[];
}

const PRISMA_SPACE = '_prisma';

/** `db migrate` records an empty database as `empty`, and `db init` as an empty string. */
const origin = (stored: unknown) =>
  stored === 'empty' || stored === '' ? {} : { from: String(stored) };

function sorted(rows: readonly Row[], key: (row: Row) => unknown): Row[] {
  return [...rows].sort((a, b) =>
    String(key(a)).localeCompare(String(key(b)), 'en', { numeric: true }),
  );
}

export async function emptyPostgres({ roles }: Sample): Promise<TestDatabase> {
  const server = await createDevDatabase();
  await withClient(server.connectionString, async (client) => {
    for (const role of roles) await client.query(`CREATE ROLE "${role}"`);
  });
  return { url: server.connectionString, close: () => server.close() };
}

export async function restoredPostgres(
  databaseJson: string,
  sample: Sample,
): Promise<RestoredDatabase> {
  const saved: {
    statements: string[];
    rows: Record<string, Row[]>;
    /** By table, each row as PostgreSQL writes it, so that no value passes through a JavaScript number. */
    applicationRows: Record<string, string[]>;
  } = JSON.parse(databaseJson);
  const database = await emptyPostgres(sample);
  await withClient(database.url, async (client) => {
    for (const statement of saved.statements) await client.query(statement);
    for (const [table, rows] of Object.entries(saved.rows)) {
      await client.query(
        `INSERT INTO prisma."${table}" SELECT * FROM jsonb_populate_recordset(null::prisma."${table}", $1::jsonb)`,
        [JSON.stringify(rows)],
      );
    }
    // The tables are filled in no particular order, so their foreign keys are not checked.
    await client.query('SET session_replication_role = replica');
    for (const [table, rows] of Object.entries(saved.applicationRows)) {
      for (const row of rows) {
        await client.query(`INSERT INTO ${table} SELECT ($1::${table}).*`, [row]);
      }
    }
    await client.query('RESET session_replication_role');
    await client.query(
      `SELECT setval(pg_get_serial_sequence('prisma.ledger', 'id'), (SELECT max(id) FROM prisma.ledger))`,
    );
  });
  const ofProject = (rows: readonly Row[]) =>
    sorted(
      rows.filter((row) => row['space'] !== PRISMA_SPACE),
      (row) => row['id'] ?? row['space'] ?? row['core_hash'],
    );
  const savedRecords = Object.fromEntries(
    Object.entries(saved.rows).map(([table, rows]) => [table, ofProject(rows)]),
  );
  return {
    ...database,
    savedRecords,
    records: () =>
      withClient(database.url, async (client) => {
        const records: Record<string, readonly Row[]> = {};
        for (const table of Object.keys(saved.rows)) {
          const now = await client.query<{ row: Row }>(
            `SELECT to_jsonb(t) AS row FROM prisma."${table}" t`,
          );
          records[table] = ofProject(now.rows.map(({ row }) => row));
        }
        return records;
      }),
    savedLedger: (savedRecords['ledger'] ?? []).map((row) => ({
      spaceId: String(row['space']),
      dirName: String(row['migration_name']),
      migrationHash: String(row['migration_hash']),
      ...origin(row['origin_core_hash']),
      to: String(row['destination_core_hash']),
      appliedAt: new Date(String(row['created_at'])).toISOString(),
    })),
    storedContracts: (savedRecords['contract'] ?? []).map((row) => String(row['core_hash'])),
  };
}

const MONGO_DATABASE = 'stored_sample';

async function startMongo() {
  const server = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const url = new URL(server.getUri());
  url.pathname = `/${MONGO_DATABASE}`;
  return { server, url: url.toString() };
}

export async function emptyMongo(): Promise<TestDatabase> {
  const { server, url } = await startMongo();
  return {
    url,
    close: async () => {
      await server.stop();
    },
  };
}

export async function restoredMongo(databaseJson: string): Promise<RestoredDatabase> {
  const { collections }: { collections: SavedCollection[] } = BSON.EJSON.parse(databaseJson, {
    relaxed: false,
  });
  const { server, url } = await startMongo();
  const client = await new MongoClient(url).connect();
  const db = client.db(MONGO_DATABASE);
  for (const { name, options, indexes, documents } of collections) {
    await db.command({ create: name, ...options });
    if (indexes.length > 0) await db.command({ createIndexes: name, indexes });
    if (documents.length > 0) await db.collection(name).insertMany(documents);
  }
  const ofProject = (documents: readonly Document[]) =>
    sorted(
      documents
        .filter(({ space, _id }) => space !== PRISMA_SPACE && _id !== PRISMA_SPACE)
        .map((document) => BSON.EJSON.serialize(document, { relaxed: false })),
      (row) => JSON.stringify(row['appliedAt'] ?? row['_id']),
    );
  const prismaCollections = collections.filter(({ name }) => name.startsWith('prisma_'));
  return {
    url,
    savedRecords: Object.fromEntries(
      prismaCollections.map(({ name, documents }) => [name, ofProject(documents)]),
    ),
    records: async () => {
      const records: Record<string, readonly Row[]> = {};
      for (const { name } of prismaCollections) {
        records[name] = ofProject(
          await db.collection(name).find({}, { promoteValues: false }).toArray(),
        );
      }
      return records;
    },
    savedLedger: prismaCollections
      .filter(({ name }) => name === 'prisma_ledger')
      .flatMap(({ documents }) => documents)
      .filter(({ space }) => space !== PRISMA_SPACE)
      .map((entry) => ({
        spaceId: String(entry['space']),
        dirName: String(entry['migrationName']),
        migrationHash: String(entry['migrationHash']),
        ...origin(entry['from']),
        to: String(entry['to']),
        appliedAt: new Date(entry['appliedAt']).toISOString(),
      })),
    storedContracts: [],
    close: async () => {
      await client.close();
      await server.stop();
    },
  };
}

interface SavedCollection {
  readonly name: string;
  readonly options: Document;
  readonly indexes: Document[];
  readonly documents: Document[];
}
