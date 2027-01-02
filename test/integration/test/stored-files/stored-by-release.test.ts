import { cpSync, globSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { assertContractHashes, type NormalizeStorage } from '@internal/contract/hashing';
import { MongoContractSerializer } from '@internal/family-mongo/ir';
import { createSnapshotContentVerifier } from '@internal/migration-tools/contract-snapshot-store';
import { readMigrationPackage } from '@internal/migration-tools/migration-reading';
import type { MigrationOps } from '@internal/migration-tools/package';
import { readRef } from '@internal/migration-tools/refs';
import { deserializeMongoOps, serializeMongoOps } from '@internal/target-mongo/control';
import postgresTarget from '@internal/target-postgres/control';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { timeouts } from '@repo/test-utils';
import { basename, dirname, join } from 'pathe';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { runOnEngine } from '../utils/cli-test-helpers';
import {
  emptyMongo,
  emptyPostgres,
  type RestoredDatabase,
  restoredMongo,
  restoredPostgres,
  type Sample,
  type TestDatabase,
} from './restored-database';
import { fixtureAppDir, isPreRelease, releases, rootVersion, samplesDir } from './stored-samples';

interface Target {
  readonly contracts: {
    deserializeContract(json: unknown): unknown;
    readonly normalizeStorage: NormalizeStorage;
  };
  readonly readsAgainAs: (ops: MigrationOps) => unknown;
  /** What this release should emit for a contract that `release` saved. */
  readonly emittedNow: (
    release: string,
    saved: EmittedContent | undefined,
    emitted: EmittedContent | undefined,
  ) => EmittedContent | undefined;
  readonly emptyDatabase: (sample: Sample) => Promise<TestDatabase>;
  /** Starts a database that holds what the release left in it. */
  readonly restoredDatabase: (databaseJson: string, sample: Sample) => Promise<RestoredDatabase>;
}

const targets: Readonly<Record<string, Target>> = {
  postgres: {
    contracts: new PostgresContractSerializer(),
    readsAgainAs: (ops) => postgresTarget.readOperations(ops),
    emittedNow: (_release, saved) => saved,
    emptyDatabase: emptyPostgres,
    restoredDatabase: restoredPostgres,
  },
  mongo: {
    contracts: new MongoContractSerializer(),
    readsAgainAs: (ops) => JSON.parse(serializeMongoOps(deserializeMongoOps(ops))),
    emittedNow: (release, saved, emitted) =>
      release === '8.0.1' && saved !== undefined ? withDocumentShapesOf(saved, emitted) : saved,
    emptyDatabase: emptyMongo,
    restoredDatabase: restoredMongo,
  },
};

/** The `application.ts` of a sample. */
interface Application {
  /** What `readRows` gives for the rows the release's client wrote. */
  readonly rows: Record<string, readonly unknown[]>;
  readRows(
    url: string,
    log: Record<'info' | 'warn' | 'error', (event: unknown) => void>,
  ): Promise<unknown>;
  /** Creates a row and gives it back as read, with the id and the defaults the client filled in. */
  addRow(url: string): Promise<{ readonly id: string }>;
  readContract?(url: string, storageHash: string): Promise<unknown>;
}

const applicationOf = (project: Project): Promise<Application> =>
  import(join(project.testDir, 'application.ts'));

interface Project {
  readonly testDir: string;
  readonly configPath: string;
}

function copyOf(sample: string): Project {
  const testDir = mkdtempSync(join(fixtureAppDir, 'test-stored-by-release-'));
  cpSync(sample, testDir, { recursive: true });
  return { testDir, configPath: join(testDir, 'prisma.config.ts') };
}

async function succeeds(project: Project, ...command: readonly string[]): Promise<unknown> {
  const result = await runOnEngine(project, command);
  expect(result.exitCode, `${command.join(' ')}: ${result.stdout}${result.stderr}`).toBe(0);
  return result.presented?.data;
}

function filesUnder(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()
      .map((file) => [file.slice(dir.length + 1), readFileSync(file, 'utf8')]),
  );
}

const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

const samples = releases.flatMap((release) =>
  readdirSync(join(samplesDir, release))
    .sort()
    .map((name) => ({ release, name, dir: join(samplesDir, release, name) })),
);

describe.each(samples)('what $release stored in the project $name', ({ release, dir }) => {
  const sample: Sample = json(join(dir, 'sample.json'));
  const target = targets[json(join(dir, 'contract.json')).target];
  if (target === undefined) throw new Error(`No reader for the target of ${dir}`);

  const saved = (pattern: string) => globSync(join(dir, pattern)).sort();
  const contracts = saved('**/contract.json');
  const migrations = saved('**/migration.json').map((file) => dirname(file));
  const deployed = migrations.filter((migration) => migration.startsWith(join(dir, 'migrations')));
  const refs = saved('**/refs/*.json');
  const spaces = ['app', ...saved('migrations/*/refs/head.json').map(spaceOf)];

  it('is every file it says it holds', () => {
    expect({
      contracts: contracts.length,
      migrations: migrations.length,
      refs: refs.length,
    }).toEqual(sample.holds);
  });

  it('includes contracts that read, and whose recorded hashes are the ones computed from them', () => {
    for (const file of contracts) {
      const contract = json(file);
      target.contracts.deserializeContract(contract);
      assertContractHashes({
        contracts: [
          {
            name: file,
            contract,
            storageHash: contract.storage.storageHash,
            profileHash: contract.profileHash,
            ...(contract.execution === undefined
              ? {}
              : { executionHash: contract.execution.executionHash }),
          },
        ],
        normalizeStorage: target.contracts.normalizeStorage,
      });
    }
  });

  it('includes migrations the commands read, whose operations keep their content and key order', async () => {
    for (const migrationDir of migrations) {
      const migration = await readMigrationPackage(migrationDir, {
        migrationsDir: dirname(dirname(migrationDir)),
        verifySnapshotContent: createSnapshotContentVerifier(target.contracts.normalizeStorage),
      });
      expect(migration.endContractJson).toBeDefined();
      expect(target.readsAgainAs(migration.ops)).toEqual(json(join(migrationDir, 'ops.json')));
      expect(JSON.stringify(target.readsAgainAs(migration.ops))).toBe(
        JSON.stringify(json(join(migrationDir, 'ops.json'))),
      );
    }
  });

  it('includes refs that read with everything they hold', async () => {
    for (const file of refs) {
      const { formatVersion: _, ...held } = json(file);
      expect(await readRef(dirname(file), basename(file, '.json'))).toMatchObject(held);
    }
  });

  describe('on the database the release left', {
    timeout: timeouts.spinUpMongoMemoryServer,
  }, () => {
    let database: RestoredDatabase;
    let project: Project;
    const onDatabase = (...command: readonly string[]) =>
      succeeds(project, ...command, '--db', database.url, '--json');
    const nothingChanged = async () => {
      expect(await database.records()).toMatchObject(database.savedRecords);
      expect(filesUnder(project.testDir)).toEqual(filesUnder(dir));
    };
    const to = sample.deployTo === undefined ? [] : ['--to', sample.deployTo];

    beforeAll(async () => {
      project = copyOf(dir);
      database = await target.restoredDatabase(
        readFileSync(join(dir, 'database.json'), 'utf8'),
        sample,
      );
    }, timeouts.spinUpMongoMemoryServer);

    afterAll(async () => {
      await database?.close();
      rmSync(project.testDir, { recursive: true, force: true });
    }, timeouts.spinUpMongoMemoryServer);

    it('is read by the commands and the client that run before the first deploy, which change no file and no saved field', async () => {
      const log = await onDatabase('migration', 'log');
      expect(Reflect.get(Object(log), 'records')).toHaveLength(database.savedLedger.length);
      expect(log).toMatchObject({ records: containing(database.savedLedger) });
      if (sample.deployTo !== undefined) {
        expect(await onDatabase('migration', 'status', ...to)).toMatchObject({
          spaces: spaces.map((spaceId) => ({
            spaceId,
            state: 'up-to-date',
            migrations: expect.arrayContaining(
              deployed
                .filter((migration) => spaceOf(migration) === spaceId)
                .map((migration) =>
                  expect.objectContaining({ dirName: basename(migration), status: 'applied' }),
                ),
            ),
          })),
          policies: { change: ['migrate'] },
          policyDifferences: [],
        });
        expect(await onDatabase('db', 'migrate', ...to, '--dry-run')).toMatchObject({
          migrations: [],
        });
      } else {
        expect(await onDatabase('db', 'update', '--dry-run')).toMatchObject({ operations: [] });
      }

      const application = await applicationOf(project);
      const warnings: unknown[] = [];
      expect(
        await application.readRows(database.url, {
          info: () => {},
          warn: (event) => warnings.push(event),
          error: (event) => warnings.push(event),
        }),
      ).toEqual(application.rows);
      expect(warnings).toEqual([]);

      for (const storageHash of database.storedContracts) {
        const { _generated: _, ...contractJson } = json(
          join(dir, 'migrations/snapshots', storageHash, 'contract.json'),
        );
        expect(await application.readContract?.(database.url, storageHash)).toMatchObject({
          kind: 'found',
          contractJson,
        });
      }
      await nothingChanged();
    });

    it('needs no change from the first deploy, and db verify accepts it', async () => {
      if (sample.deployTo === undefined) {
        expect(await onDatabase('db', 'update')).toMatchObject({ operations: [] });
        // An update with nothing to do signs the database again and may add to the ledger.
        const records = await database.records();
        for (const [table, rows] of Object.entries(database.savedRecords)) {
          expect(records[table], table).toEqual(
            containing(rows.map(({ signed_at: _s, updatedAt: _u, ...row }) => row)),
          );
        }
      } else {
        expect(await onDatabase('db', 'migrate', ...to)).toMatchObject({ migrations: [] });
        await nothingChanged();
      }
      expect(await onDatabase('migration', 'log')).toMatchObject({
        records: containing(database.savedLedger),
      });
      expect(await onDatabase('db', 'verify')).toMatchObject({
        outcome: 'match',
        spaces: spaces.map((spaceId) => ({ spaceId, issues: [], warnings: [] })),
        unclaimed: [],
      });
    });

    it('keeps its rows, and takes a new one from the client', async () => {
      const application = await applicationOf(project);
      const silent = { info: () => {}, warn: () => {}, error: () => {} };
      expect(await application.readRows(database.url, silent)).toEqual(application.rows);
      expect((await application.addRow(database.url)).id).toMatch(/^[0-9a-f-]{24,36}$/);
    });

    it('has a project whose migrations pass migration check, and whose contract is emitted as the release emitted it', async () => {
      if (migrations.length > 0) await succeeds(project, 'migration', 'check');
      await succeeds(project, 'contract', 'emit');
      const [emitted, saved] = [project.testDir, dir].map((folder) =>
        emittedContent(json(join(folder, 'contract.json'))),
      );
      const expected = target.emittedNow(release, saved, emitted);
      expect(emitted).toEqual(expected);

      if (expected !== saved && migrations.length > 0) {
        const planned = await succeeds(
          project,
          'migration',
          'plan',
          '--name',
          'document-shapes',
          '--json',
        );
        expect(planned).toMatchObject({
          noOp: false,
          operations: collectionsWithOtherValidators(saved, expected).map((collection) =>
            expect.objectContaining({
              label: expect.stringMatching(`^Update validator on ${collection}\\b`),
            }),
          ),
        });
      }
    });
  });

  describe.runIf(sample.deployTo !== undefined)(
    'on an empty database',
    {
      timeout: timeouts.spinUpMongoMemoryServer,
    },
    () => {
      let close: (() => Promise<void>) | undefined;
      afterEach(async () => {
        await close?.();
      }, timeouts.spinUpMongoMemoryServer);

      it('is a set of migrations that db migrate applies, and db verify accepts the result', async () => {
        const database = await target.emptyDatabase(sample);
        const project = copyOf(dir);
        close = async () => {
          await database.close();
          rmSync(project.testDir, { recursive: true, force: true });
        };
        const onDatabase = (...command: readonly string[]) =>
          succeeds(project, ...command, '--db', database.url, '--json');

        expect(
          await onDatabase(
            'db',
            'migrate',
            '--to',
            String(sample.deployTo),
            '--permit-policy-change',
          ),
        ).toMatchObject({ migrations: { length: deployed.length } });
        const log = await onDatabase('migration', 'log');
        expect(Reflect.get(Object(log), 'records')).toHaveLength(deployed.length);
        expect(log).toMatchObject({
          records: containing(
            deployed.map((migration) => {
              const { from, to, migrationHash } = json(join(migration, 'migration.json'));
              return {
                spaceId: spaceOf(migration),
                dirName: basename(migration),
                migrationHash,
                to,
                ...(from === null ? {} : { from }),
              };
            }),
          ),
        });
        expect(await onDatabase('db', 'verify')).toMatchObject({
          outcome: 'match',
          spaces: spaces.map((spaceId) => ({ spaceId, issues: [], warnings: [] })),
          unclaimed: [],
        });
      });
    },
  );
});

/** The space of a file or directory at `migrations/<space>/<directory>/…` in a project. */
function spaceOf(path: string): string {
  const [, space = ''] = path.slice(path.lastIndexOf('/migrations/') + 1).split('/');
  return space;
}

/** Matches a list that has each of `items`, whatever fields and other items it has too. */
function containing(items: readonly object[]): unknown {
  return expect.arrayContaining(items.map((item) => expect.objectContaining(item)));
}

interface StoredContract extends Record<string, unknown> {
  readonly target: string;
  readonly extensions: Record<string, { id: string; familyId: string; targetId: string }>;
  readonly storage: {
    storageHash: string;
    readonly namespaces: Record<
      string,
      {
        readonly entries: {
          readonly collection?: Record<string, Record<string, unknown>>;
          valueObject?: unknown;
        };
      }
    >;
  };
}

type EmittedContent = ReturnType<typeof emittedContent>;

/** What a later release must emit unchanged for an unchanged source, format version included, because the release that wrote it must still read it. What an extension says about itself may grow. */
function emittedContent({ meta: _meta, _generated, extensions, ...content }: StoredContract) {
  return {
    ...content,
    extensions: Object.fromEntries(
      Object.entries(extensions).map(([key, { id, familyId, targetId }]) => [
        key,
        { id, familyId, targetId },
      ]),
    ),
  };
}

function withoutDataTypes(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value), (key, each) => (key === 'dataType' ? undefined : each));
}

const SAFE_RANGE = { minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER };

/** What a release after 8.0.1 adds to the validator of a number field, by the BSON type that Prisma writes: the other BSON types that the field accepts, and the conditions on them (ADR 367). */
const NUMBER_VALIDATORS: Readonly<
  Record<string, { others: readonly string[]; branches: readonly object[] }>
> = {
  int: {
    others: ['long', 'double'],
    branches: [
      {
        bsonType: ['long', 'double'],
        multipleOf: 1,
        minimum: -2147483648,
        maximum: 2147483647,
      },
    ],
  },
  long: {
    others: ['int', 'double'],
    branches: [{ bsonType: 'int' }, { bsonType: 'double', multipleOf: 1, ...SAFE_RANGE }],
  },
  double: {
    others: ['int', 'long'],
    branches: [{ bsonType: 'int' }, { bsonType: 'long', ...SAFE_RANGE }],
  },
};

/** A validator of 8.0.1, in which each number field accepts the numbers that this release lets it accept. */
function withNumbersOfOtherTypes(validator: unknown): unknown {
  return JSON.parse(JSON.stringify(validator), (_key, schema) => {
    const written = [schema?.bsonType].flat();
    const number = NUMBER_VALIDATORS[written.filter((type) => type !== 'null').join()];
    return number === undefined
      ? schema
      : {
          bsonType: [...written, ...number.others],
          anyOf: [{ bsonType: schema.bsonType }, ...number.branches],
        };
  });
}

function collectionsWithOtherValidators(
  saved: EmittedContent | undefined,
  expected: EmittedContent | undefined,
): readonly string[] {
  return Object.entries(expected?.storage.namespaces ?? {}).flatMap(([namespaceId, { entries }]) =>
    Object.entries(entries.collection ?? {})
      .filter(
        ([name, collection]) =>
          JSON.stringify(collection['validator']) !==
          JSON.stringify(
            saved?.storage.namespaces[namespaceId]?.entries.collection?.[name]?.['validator'],
          ),
      )
      .map(([name]) => name)
      .sort(),
  );
}

/** What this release should emit for a MongoDB contract that 8.0.1 saved: `saved`, with the `documentShapes` and value object data types of `emitted`, the validators that accept numbers of other BSON types, and a storage hash that differs from the saved one. 8.0.1 had narrower validators and no `documentShapes`, and MongoDB was Early Access then (ADR 360, ADR 367). Every other difference fails the test. No other release or difference is allowed for. */
function withDocumentShapesOf(saved: EmittedContent, emitted: EmittedContent | undefined) {
  const expected = structuredClone(saved);
  expected.storage.storageHash = expect.not.stringMatching(saved.storage.storageHash);
  for (const [namespaceId, { entries }] of Object.entries(expected.storage.namespaces)) {
    for (const [name, collection] of Object.entries(entries.collection ?? {})) {
      const documentShapes: unknown =
        emitted?.storage.namespaces[namespaceId]?.entries.collection?.[name]?.['documentShapes'];
      expect(documentShapes, name).toEqual([
        expect.objectContaining({ fields: expect.objectContaining({ _id: expect.anything() }) }),
      ]);
      collection['documentShapes'] = documentShapes;
      if (collection['validator'] !== undefined) {
        collection['validator'] = withNumbersOfOtherTypes(collection['validator']);
      }
    }
    if (entries.valueObject !== undefined) {
      const valueObject = emitted?.storage.namespaces[namespaceId]?.entries.valueObject;
      expect(withoutDataTypes(valueObject)).toEqual(entries.valueObject);
      entries.valueObject = valueObject;
    }
  }
  return expected;
}

it('there are samples of PostgreSQL and MongoDB, and once the root version is a release, only samples of releases', () => {
  expect(samples.map(({ dir }) => json(join(dir, 'contract.json')).target)).toEqual(
    expect.arrayContaining(['mongo', 'postgres']),
  );
  expect(isPreRelease(rootVersion) ? [] : releases.filter(isPreRelease)).toEqual([]);
});
