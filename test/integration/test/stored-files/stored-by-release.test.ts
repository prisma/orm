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
  readonly emptyDatabase: (sample: Sample) => Promise<TestDatabase>;
  /** Starts a database that holds what the release left in it. */
  readonly restoredDatabase: (databaseJson: string, sample: Sample) => Promise<RestoredDatabase>;
}

const targets: Readonly<Record<string, Target>> = {
  postgres: {
    contracts: new PostgresContractSerializer(),
    readsAgainAs: (ops) => postgresTarget.readOperations(ops),
    emptyDatabase: emptyPostgres,
    restoredDatabase: restoredPostgres,
  },
  mongo: {
    contracts: new MongoContractSerializer(),
    readsAgainAs: (ops) => JSON.parse(serializeMongoOps(deserializeMongoOps(ops))),
    emptyDatabase: emptyMongo,
    restoredDatabase: restoredMongo,
  },
};

/** The `application.ts` of a sample. */
interface Application {
  query(url: string, log: Record<'info' | 'warn' | 'error', (event: unknown) => void>): unknown;
  readContract?(url: string, storageHash: string): Promise<unknown>;
}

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

describe.each(samples)('what $release stored in the project $name', ({ dir }) => {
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
      expect(log).toMatchObject({
        records: expect.arrayContaining(
          database.savedLedger.map((entry) => expect.objectContaining(entry)),
        ),
      });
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

      const application: Application = await import(join(project.testDir, 'application.ts'));
      const warnings: unknown[] = [];
      expect(
        await application.query(database.url, {
          info: () => {},
          warn: (event) => warnings.push(event),
          error: (event) => warnings.push(event),
        }),
      ).toEqual([]);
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
        // An update with nothing to do signs the database again, so the records are compared before it.
        expect(await onDatabase('db', 'update')).toMatchObject({ operations: [] });
      } else {
        expect(await onDatabase('db', 'migrate', ...to)).toMatchObject({ migrations: [] });
        await nothingChanged();
      }
      expect(await onDatabase('db', 'verify')).toMatchObject({
        outcome: 'match',
        spaces: spaces.map((spaceId) => ({ spaceId, issues: [], warnings: [] })),
        unclaimed: [],
      });
    });

    it('has a project whose migrations pass migration check, and whose contract is emitted with the same hashes and models', async () => {
      if (migrations.length > 0) await succeeds(project, 'migration', 'check');
      await succeeds(project, 'contract', 'emit');
      const {
        extensions: _e,
        meta: _m,
        _generated: _g,
        formatVersion: _f,
        ...covered
      } = json(join(dir, 'contract.json'));
      const emitted = json(join(project.testDir, 'contract.json'));
      expect(emitted).toMatchObject(covered);
      expect(hashesOf(emitted)).toEqual(hashesOf(covered));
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

function hashesOf(contract: {
  readonly profileHash: string;
  readonly storage: { readonly storageHash: string };
  readonly execution?: { readonly executionHash: string };
}) {
  return {
    storage: contract.storage.storageHash,
    profile: contract.profileHash,
    execution: contract.execution?.executionHash,
  };
}

it('there are samples of PostgreSQL and MongoDB, and once the root version is a release, only samples of releases', () => {
  expect(samples.map(({ dir }) => json(join(dir, 'contract.json')).target)).toEqual(
    expect.arrayContaining(['mongo', 'postgres']),
  );
  expect(isPreRelease(rootVersion) ? [] : releases.filter(isPreRelease)).toEqual([]);
});
