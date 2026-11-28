import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import {
  computeExecutionHash,
  computeProfileHash,
  computeStorageHash,
} from '@internal/contract/hashing';
import { normalizeSqlStorage } from '@internal/sql-contract/normal-form';
import { join } from 'pathe';
import { afterAll, describe, expect, it } from 'vitest';
import {
  copyFixture,
  editFile,
  fixturesDir,
  readTree,
  removeWorkDirs,
  runScript,
} from './test-helpers';

afterAll(removeWorkDirs);

const POSTGRES_CONTRACT = 'src/prisma/contract.json';

type Matrix = Record<string, Record<string, boolean>>;

function profileHashOf(contract: { target: string; targetFamily: string }, required: Matrix) {
  return computeProfileHash({
    target: contract.target,
    targetFamily: contract.targetFamily,
    requiredCapabilities: required,
  });
}

describe('a PostgreSQL contract that lists interactive transactions under sql', () => {
  const root = copyFixture('before', 'postgres-app');
  editFile(root, POSTGRES_CONTRACT, (text) =>
    text.replace('    "sql": {\n', '    "sql": {\n      "interactiveTransactions": true,\n'),
  );
  const run = runScript(root);
  const after = readTree(root);
  const contract = JSON.parse(after[POSTGRES_CONTRACT] ?? '{}');

  it('requires them of the connection, and hashes the renamed list', () => {
    expect({
      status: run.status,
      conn: contract.requiredCapabilities.conn,
      interactiveTransactionsOfTheDatabase:
        contract.requiredCapabilities.db.interactiveTransactions,
      profileHash: contract.profileHash,
    }).toEqual({
      status: 0,
      conn: { interactiveTransactions: true },
      interactiveTransactionsOfTheDatabase: undefined,
      profileHash: profileHashOf(contract, contract.requiredCapabilities),
    });
  });

  it('types them under conn in the contract.d.ts', () => {
    expect(after[POSTGRES_CONTRACT.replace('.json', '.d.ts')]).toContain(
      '    readonly conn: {\n      readonly interactiveTransactions: true;\n    };\n',
    );
  });
});

describe('a contract whose two old keys become one key with different values', () => {
  it('is refused, naming the key, and no file changes', () => {
    const root = copyFixture('before', 'postgres-app');
    editFile(root, POSTGRES_CONTRACT, (text) =>
      text.replace('    "sql": {\n', '    "sql": {\n      "distinctOn": false,\n'),
    );
    const edited = readTree(root);
    const run = runScript(root);
    expect({ status: run.status, stderr: run.stderr, tree: readTree(root) }).toEqual({
      status: 1,
      stderr: `Changed no file, because:\n  ${POSTGRES_CONTRACT}: its "capabilities" give the flag "distinctOn" two values, which become one key, db.distinctOn\n`,
      tree: edited,
    });
  });
});

describe('a PostgreSQL contract written with four-space indentation and CRLF line endings', () => {
  it('keeps both in the renamed list', () => {
    const root = copyFixture('before', 'postgres-app');
    editFile(root, POSTGRES_CONTRACT, (text) =>
      JSON.stringify(JSON.parse(text), null, 4).replaceAll('\n', '\r\n'),
    );
    expect(runScript(root).status).toBe(0);
    const text = readTree(root)[POSTGRES_CONTRACT] ?? '';
    expect(text).toBe(JSON.stringify(JSON.parse(text), null, 4).replaceAll('\n', '\r\n'));
    expect(text).toContain('\r\n    "requiredCapabilities": {\r\n        "db": {\r\n');
  });
});

/**
 * A contract of `target` as a release before this one stored it, with `capabilities`. Its storage, execution and profile hashes already take this release's values, so the script's only change is the capabilities, which a target's contract other than PostgreSQL keeps whole.
 */
function contractOfTarget(target: string, capabilities: Matrix, required: Matrix): string {
  const emitted = JSON.parse(
    readFileSync(join(fixturesDir, 'after', 'postgres-app', POSTGRES_CONTRACT), 'utf8'),
  );
  const { requiredCapabilities: _requiredCapabilities, ...rest } = emitted;
  const { storageHash: _storageHash, ...storage } = emitted.storage;
  const { executionHash: _executionHash, ...execution } = emitted.execution;
  const targeted = { target, targetFamily: emitted.targetFamily };
  return JSON.stringify(
    {
      ...rest,
      target,
      profileHash: profileHashOf(targeted, required),
      storage: {
        ...storage,
        storageHash: computeStorageHash({
          ...targeted,
          storage,
          normalizeStorage: normalizeSqlStorage,
        }),
      },
      execution: { ...execution, executionHash: computeExecutionHash({ ...targeted, execution }) },
      capabilities,
    },
    null,
    2,
  );
}

const mysqlCapabilities = {
  orderBy: true,
  limit: true,
  foreignKeys: true,
  enums: true,
  defaultInInsert: true,
  jsonAgg: true,
  outerReferencesInDerivedTables: true,
  jsonAggWithoutTruncation: true,
};

const sqliteCapabilities = {
  orderBy: true,
  limit: true,
  jsonAgg: true,
  outerReferencesInDerivedTables: true,
  jsonAggWithoutTruncation: true,
  returning: true,
  foreignKeys: true,
  insertOnConflictSkip: true,
  insertOnConflictWithoutTarget: true,
  insertOnConflictTarget: true,
};

describe.each([
  { target: 'mysql', database: mysqlCapabilities },
  {
    target: 'mariadb',
    database: {
      ...mysqlCapabilities,
      outerReferencesInDerivedTables: false,
      jsonAggWithoutTruncation: false,
    },
  },
  { target: 'sqlite', database: sqliteCapabilities },
])('a $target contract stored with its adapter’s list', ({ target, database }) => {
  it('requires the database’s flags under db and interactive transactions under conn, keeping every flag', () => {
    const root = mkdtempSync(join(tmpdir(), 'contract-hash-inputs-'));
    const required = { db: database, conn: { interactiveTransactions: true } };
    writeFileSync(
      join(root, 'contract.json'),
      contractOfTarget(target, { sql: { ...database, interactiveTransactions: true } }, required),
    );
    const run = runScript(root);
    const contract = JSON.parse(readFileSync(join(root, 'contract.json'), 'utf8'));
    expect({
      status: run.status,
      stderr: run.stderr,
      capabilities: contract.capabilities,
      requiredCapabilities: contract.requiredCapabilities,
      profileHash: contract.profileHash,
    }).toEqual({
      status: 0,
      stderr: '',
      capabilities: undefined,
      requiredCapabilities: required,
      profileHash: profileHashOf(contract, required),
    });
  });
});
