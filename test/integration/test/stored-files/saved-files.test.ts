import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { canonicalizeContractToObject } from '@internal/contract/hashing';
import type { Contract } from '@internal/contract/types';
import { MongoContractSerializer } from '@internal/family-mongo/ir';
import type { ContractSerializer } from '@internal/framework-components/control';
import { deserializeMongoOps } from '@internal/target-mongo/control';
import { MysqlContractSerializer } from '@internal/target-mysql/runtime';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { SqliteContractSerializer } from '@internal/target-sqlite/runtime';
import { dirname, join, relative } from 'pathe';
import { describe, expect, it } from 'vitest';

const repoRoot = join(import.meta.dirname, '../../../..');

interface ContractReader {
  read(json: unknown): unknown;
  /** The `contract.json` content `prisma contract emit` writes for the contract read from `json`, without `_generated`. */
  writeAgain(json: unknown): Record<string, unknown>;
}

function readerOf<TContract extends Contract>(
  serializer: ContractSerializer<TContract>,
): ContractReader {
  return {
    read: (json) => serializer.deserializeContract(json),
    writeAgain: (json) => {
      const contract = serializer.deserializeContract(json);
      return canonicalizeContractToObject(contract, {
        serializeContract: () => serializer.serializeContract(contract),
        normalizeStorage: serializer.normalizeStorage,
      });
    },
  };
}

const contractReaders: Readonly<Record<string, ContractReader>> = {
  postgres: readerOf(new PostgresContractSerializer()),
  sqlite: readerOf(new SqliteContractSerializer()),
  mysql: readerOf(new MysqlContractSerializer()),
  mariadb: readerOf(new MysqlContractSerializer()),
  mongo: readerOf(new MongoContractSerializer()),
};

/** The text `prisma contract emit` writes for the contract read from `text`. */
function writtenAgain(text: string): string | undefined {
  const json = JSON.parse(text);
  const reader = contractReaders[String(Reflect.get(Object(json), 'target'))];
  if (reader === undefined) return undefined;
  const generated = Reflect.get(Object(json), '_generated');
  return JSON.stringify(
    { ...reader.writeAgain(json), ...(generated === undefined ? {} : { _generated: generated }) },
    null,
    2,
  );
}

const upgrade = 'test/integration/test/upgrade-instructions';
const snapshotFiles = (hashes: readonly string[]) =>
  hashes.map((hash) => `migrations/snapshots/${hash}/contract.json`);
const telemetrySnapshots = snapshotFiles([
  'dd254567cfa1d8d92dc84ba6b5da83fd1610db7eb85adf83da58985dda6c180b',
  'f8cf5ef0c56e27d5cb0245a1f69c315ae41e90e54e5db7c2ac38eca8f5affd6c',
]);
const telemetrySnapshotsBeforeTheHashScript = snapshotFiles([
  '269d0430c7c70fa502e75feb52d9219c0339daa041c6cc9fb4ecb5ad8d0373b6',
  '2c0677a6b6e5b60bb328a78d882483d8a00804e00c1e05fba259ff8304882558',
]);

/**
 * Saved files that no reader of this release is meant to read, each by name. Every other saved
 * `contract.json` and MongoDB `ops.json` must read, so a new file is never left out by accident.
 */
const notRead: readonly { readonly path: string; readonly why: string }[] = [
  ...[
    'client-takes-contract-value',
    'data-type-in-contract',
    'data-type-values',
    'expand-type-aliases',
    'mongo-field-storage-names',
    'mongo-index-names',
    'remove-nocheck',
    'value-objects-in-storage',
  ].map((script) => ({
    path: `${upgrade}/${script}/`,
    why: 'the fixtures of an earlier upgrade script, in the formats before and after that script',
  })),
  {
    path: `${upgrade}/stored-files-format-version/fixtures/before/`,
    why: 'the files before the format version script, as release candidates wrote them',
  },
  ...telemetrySnapshotsBeforeTheHashScript.map((file) => ({
    path: `${upgrade}/stored-files-format-version/fixtures/after/app/${file}`,
    why: 'copies of the telemetry backend snapshots below, under the names they had before the contract hash script',
  })),
  {
    path: `${upgrade}/unbound-namespace-id/fixtures/before/`,
    why: 'the files before the unbound-namespace-id script, which name the late-binding namespace `__unbound__`',
  },
  {
    path: 'packages/3-targets/sqlite/1-target/migrations/snapshots/9f8c1b9edbd59535929de634b6665f8a0793268af8f98f45f9dd4d488d25a507/',
    why: "the contract of Prisma's own SQLite tables as 8.0.0-rc.27 and rc.28 wrote it, which the migration that renames the namespace starts from",
  },
  {
    path: `${upgrade}/contract-hash-inputs/fixtures/`,
    why: 'the fixtures of the contract hash script: copies of the migration graph examples below, and contracts that hold every default a family leaves out, written only to be hashed',
  },
  ...telemetrySnapshots.map((file) => ({
    path: `apps/telemetry-backend/${file}`,
    why: 'snapshots in a contract shape from before 8.0.0-rc.1, which no reader of 8.0 reads',
  })),
  ...[
    'converging-branches',
    'diamond',
    'long-spine',
    'multi-branch',
    'showcase',
    'skip-rollback',
    'wide-fan',
  ].map((graph) => ({
    path: `examples/prisma-8-demo/fixtures/${graph}/`,
    why: 'migration graph examples in a contract shape from before 8.0.0-rc.1 (see gotchas.md)',
  })),
  {
    path: 'test/integration/test/fixtures/cli/cli-e2e-test-app/fixtures/cli-journeys/prisma7-rc18-stored/',
    why: 'the files 8.0.0-rc.18 stored, which a journey reads only after running every upgrade step since',
  },
  ...[
    'app/src/',
    'app/migrations/snapshots/',
    'extension/src/',
    'extension/migrations/snapshots/',
  ].map((dir) => ({
    path: `${upgrade}/stored-files-format-version/fixtures/after/${dir}`,
    why: 'the contracts after the format version script, which keep `capabilities` until the contract hash script renames it',
  })),
  ...[
    'postgres-app/src/',
    'postgres-app/migrations/snapshots/',
    'mongo-app/src/',
    'mongo-app/migrations/snapshots/',
    'postgres-emptied-value/src/',
    'postgres-emptied-value/migrations/snapshots/',
    'postgres-emptied-value-and-policy/src/',
    'postgres-emptied-value-and-policy/migrations/snapshots/',
  ].map((dir) => ({
    path: `test/integration/test/release-candidate-projects/fixtures/8.0.0-rc.25/${dir}`,
    why: 'the contracts 8.0.0-rc.25 wrote, kept as it wrote them: this release refuses them until the contract hash script renames their capabilities',
  })),
  {
    path: 'test/e2e/framework/test/fixtures/release-candidate/',
    why: 'the files 8.0.0-rc.25 stored, which a test shows are refused and rewritten by the contract hash script',
  },
  {
    path: 'packages/3-targets/postgres/9-facade/test/fixtures/emitted-before-capabilities-by-version/',
    why: 'a contract 8.0.0-rc.25 emitted, which a test shows is refused',
  },
  {
    path: 'packages/2-mongo-family/7-runtime/test/fixtures/contract.json',
    why: 'a type test fixture: only its contract.d.ts is used',
  },
  ...['mixed', 'upgraded'].map((project) => ({
    path: `packages/1-framework/3-tooling/migration/test/fixtures/mixed-format-versions/${project}/migrations/snapshots/`,
    why: 'snapshots in contract shapes an earlier release wrote, kept so the loader test reads a project holding files of both format versions',
  })),
];

function savedFiles(name: string): readonly string[] {
  return execFileSync('git', ['ls-files', `*${name}`], { cwd: repoRoot, encoding: 'utf8' })
    .trim()
    .split('\n')
    .filter((file) => file.split('/').at(-1) === name)
    .filter((file) => !notRead.some(({ path }) => file.startsWith(path)));
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(join(repoRoot, file), 'utf8'));
}

function refusalOf(read: () => unknown): string | undefined {
  try {
    read();
    return undefined;
  } catch (error) {
    return String(error instanceof Error ? error.message : error).split('\n')[0];
  }
}

const contractFiles = savedFiles('contract.json');

/** The family of the contract snapshot the migration of `opsFile` ends at, when the repository holds it. */
function familyOfMigration(opsFile: string): string | undefined {
  const manifest = join(repoRoot, dirname(opsFile), 'migration.json');
  if (!existsSync(manifest)) return undefined;
  const to = String(Reflect.get(Object(readJson(relative(repoRoot, manifest))), 'to'));
  for (let dir = dirname(dirname(opsFile)); dir !== '.'; dir = dirname(dir)) {
    const snapshot = join(dir, 'snapshots', to, 'contract.json');
    if (existsSync(join(repoRoot, snapshot))) {
      return String(Reflect.get(Object(readJson(snapshot)), 'targetFamily'));
    }
  }
  return undefined;
}

/**
 * Each saved `ops.json` with operations: a MongoDB one when the snapshot its migration ends at is a MongoDB contract, or, when the repository holds no such snapshot, when no operation has the `target` that every SQL operation has.
 */
const mongoOpsFiles = savedFiles('ops.json').filter((file) => {
  const operations = readJson(file);
  if (!Array.isArray(operations) || operations.length === 0) return false;
  const family = familyOfMigration(file);
  return family === undefined
    ? operations.every((operation) => !Reflect.has(Object(operation), 'target'))
    : family === 'mongo';
});

/** Emitted contracts kept as an earlier release wrote them, each with the reason. */
const writtenByAnEarlierRelease: readonly { readonly path: string; readonly why: string }[] = [
  {
    path: 'packages/3-targets/postgres/9-facade/test/fixtures/emitted-before-capabilities-by-version/',
    why: 'a contract as a release before the capability lists by database version emitted it',
  },
  {
    path: 'packages/9-public/@prisma/orm-better-auth/test/fixtures/release-candidate/',
    why: 'a contract a release candidate emitted',
  },
  {
    path: 'test/e2e/framework/test/fixtures/release-candidate/',
    why: 'contracts a release candidate emitted',
  },
  {
    path: 'test/integration/test/date-time-defaults/_fixture-before-canonical-form/',
    why: 'a contract as a release before the family normal form emitted it',
  },
  {
    path: 'test/integration/test/release-candidate-projects/fixtures/',
    why: 'projects as release candidates wrote them',
  },
  {
    path: `${upgrade}/unbound-namespace-id/fixtures/before/`,
    why: 'projects before the unbound-namespace-id script, as 8.0.0-rc.28 wrote them',
  },
  {
    path: 'packages/1-framework/3-tooling/migration/test/fixtures/mixed-format-versions/mixed/',
    why: 'a project before the format version script, as a release candidate wrote it',
  },
];

/** The saved contracts `prisma contract emit` wrote with this release. Snapshots are written by the snapshot store, in another layout. */
const emittedFiles = contractFiles.filter(
  (file) =>
    !file.includes('/snapshots/') &&
    !writtenByAnEarlierRelease.some(({ path }) => file.startsWith(path)) &&
    readFileSync(join(repoRoot, file), 'utf8').includes('"_generated"'),
);

describe('the stored files saved in the repository', () => {
  it(`include ${contractFiles.length} contract.json files, each of which its target reads`, () => {
    const refused = contractFiles.flatMap((file) => {
      const json = readJson(file);
      const target = String(Reflect.get(Object(json), 'target'));
      const reader = contractReaders[target];
      const reason =
        reader === undefined
          ? `no reader for target "${target}"`
          : refusalOf(() => reader.read(json));
      return reason === undefined ? [] : [`${file}: ${reason}`];
    });
    expect(refused).toEqual([]);
    expect(contractFiles.length).toBeGreaterThan(300);
  });

  it(`include ${emittedFiles.length} contract.json files that prisma contract emit wrote with this release, each of which reads and is written again byte for byte`, () => {
    const emitted = emittedFiles;
    const changed = emitted.filter((file) => {
      const text = readFileSync(join(repoRoot, file), 'utf8');
      return writtenAgain(text) !== text.replace(/\n$/, '');
    });
    expect(changed).toEqual([]);
    expect(emitted.length).toBeGreaterThan(100);
  });

  it(`include ${mongoOpsFiles.length} MongoDB ops.json files, each of which the MongoDB reader reads`, () => {
    const refused = mongoOpsFiles.flatMap((file) => {
      const operations = readJson(file);
      const reason = Array.isArray(operations)
        ? refusalOf(() => deserializeMongoOps(operations))
        : 'not a list of operations';
      return reason === undefined ? [] : [`${file}: ${reason}`];
    });
    expect(refused).toEqual([]);
    expect(mongoOpsFiles.length).toBeGreaterThanOrEqual(10);
  });
});
