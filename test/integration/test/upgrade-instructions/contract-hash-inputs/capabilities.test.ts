import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { computeExecutionHash } from '@internal/contract/execution-hash';
import { computeProfileHash, computeStorageHash } from '@internal/contract/hashing';
import { normalizeSqlStorage } from '@internal/sql-contract/normal-form';
import { join } from 'pathe';
import { afterAll, describe, expect, it } from 'vitest';
import {
  copyFixture,
  editFile,
  emptyWorkDir,
  fixturesDir,
  readTree,
  removeWorkDirs,
  runScript,
} from './test-helpers';

afterAll(removeWorkDirs);

const POSTGRES_CONTRACT = 'src/prisma/contract.json';

type Matrix = Record<string, Record<string, boolean>>;

function profileHashOf(required: readonly string[]) {
  return computeProfileHash({ requiredCapabilities: required });
}

function keysOf(matrix: Matrix): readonly string[] {
  return Object.entries(matrix)
    .flatMap(([namespace, flags]) =>
      Object.entries(flags).flatMap(([flag, on]) => (on ? [`${namespace}.${flag}`] : [])),
    )
    .sort();
}

describe('a PostgreSQL contract that lists interactive transactions under sql', () => {
  const root = copyFixture('before', 'postgres-app');
  editFile(root, POSTGRES_CONTRACT, (text) =>
    text.replace('    "sql": {\n', '    "sql": {\n      "interactiveTransactions": true,\n'),
  );
  const run = runScript(root);
  const after = readTree(root);
  const contract = JSON.parse(after[POSTGRES_CONTRACT] ?? '{}');

  it('requires them of the connection, and hashes the list', () => {
    expect({
      status: run.status,
      connection: contract.requiredCapabilities.includes('conn.interactiveTransactions'),
      database: contract.requiredCapabilities.includes('db.interactiveTransactions'),
      sorted: [...contract.requiredCapabilities].sort(),
      profileHash: contract.profileHash,
    }).toEqual({
      status: 0,
      connection: true,
      database: false,
      sorted: contract.requiredCapabilities,
      profileHash: profileHashOf(contract.requiredCapabilities),
    });
  });

  it('types the key in the list in the contract.d.ts', () => {
    expect(after[POSTGRES_CONTRACT.replace('.json', '.d.ts')]).toContain(
      "  readonly requiredCapabilities: readonly (\n    | 'conn.interactiveTransactions'\n",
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
  it("keeps both in the list's layout", () => {
    const root = copyFixture('before', 'postgres-app');
    editFile(root, POSTGRES_CONTRACT, (text) =>
      JSON.stringify(JSON.parse(text), null, 4).replaceAll('\n', '\r\n'),
    );
    expect(runScript(root).status).toBe(0);
    const text = readTree(root)[POSTGRES_CONTRACT] ?? '';
    expect(text).toBe(JSON.stringify(JSON.parse(text), null, 4).replaceAll('\n', '\r\n'));
    expect(text).toContain(
      '\r\n    "requiredCapabilities": [\r\n        "db.checkConstraint",\r\n',
    );
  });
});

/**
 * A contract of `target` as a release before this one stored it, with `capabilities`. Its storage, execution and profile hashes already take this release's values, so the script's only change is the capabilities, which a target's contract other than PostgreSQL keeps whole.
 */
function contractOfTarget(
  target: string,
  capabilities: Record<string, unknown>,
  required: readonly string[],
): string {
  const emitted = JSON.parse(
    readFileSync(join(fixturesDir, 'after', 'postgres-app', POSTGRES_CONTRACT), 'utf8'),
  );
  const { requiredCapabilities: _requiredCapabilities, ...rest } = emitted;
  const { storageHash: _storageHash, ...storage } = emitted.storage;
  const { executionHash: _executionHash, ...execution } = emitted.execution;
  return JSON.stringify(
    {
      ...rest,
      target,
      profileHash: profileHashOf(required),
      storage: {
        ...storage,
        storageHash: computeStorageHash({ storage, normalizeStorage: normalizeSqlStorage }),
      },
      execution: { ...execution, executionHash: computeExecutionHash({ execution }) },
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
    const root = emptyWorkDir();
    const required = keysOf({ db: database, conn: { interactiveTransactions: true } });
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
      profileHash: profileHashOf(required),
    });
  });
});

describe('a contract a development build wrote, with its required capabilities grouped by provider', () => {
  const grouped = {
    db: { returning: true, lateral: true, distinctOn: false },
    conn: { interactiveTransactions: true },
  };
  const required = ['conn.interactiveTransactions', 'db.lateral', 'db.returning'];
  const root = emptyWorkDir();
  const listed = JSON.parse(contractOfTarget('postgres', {}, required));
  const { capabilities: _capabilities, ...withoutCapabilities } = listed;
  writeFileSync(
    join(root, 'contract.json'),
    JSON.stringify(
      {
        ...withoutCapabilities,
        requiredCapabilities: grouped,
        profileHash: computeProfileHashOfGroups(grouped),
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(root, 'contract.d.ts'),
    [
      'export type Contract = {',
      "  readonly target: 'postgres';",
      '  readonly requiredCapabilities: {',
      '    readonly conn: { readonly interactiveTransactions: true };',
      '    readonly db: {',
      '      readonly distinctOn: false;',
      '      readonly lateral: true;',
      '      readonly returning: true;',
      '    };',
      '  };',
      '  readonly extensions: {};',
      '};',
      '',
    ].join('\n'),
  );
  const run = runScript(root);
  const contract = JSON.parse(readFileSync(join(root, 'contract.json'), 'utf8'));

  it('gets the sorted list of keys that are on, and the profile hash of that list', () => {
    expect({
      status: run.status,
      stderr: run.stderr,
      requiredCapabilities: contract.requiredCapabilities,
      profileHash: contract.profileHash,
    }).toEqual({
      status: 0,
      stderr: '',
      requiredCapabilities: required,
      profileHash: profileHashOf(required),
    });
  });

  it('types the list as an array of the union of its keys in the contract.d.ts beside it', () => {
    expect(readFileSync(join(root, 'contract.d.ts'), 'utf8')).toBe(
      [
        'export type Contract = {',
        "  readonly target: 'postgres';",
        '  readonly requiredCapabilities: readonly (',
        "    'conn.interactiveTransactions' | 'db.lateral' | 'db.returning'",
        '  )[];',
        '  readonly extensions: {};',
        '};',
        '',
      ].join('\n'),
    );
  });

  it('changes nothing on a second run', () => {
    expect(runScript(root).status).toBe(0);
    expect(JSON.parse(readFileSync(join(root, 'contract.json'), 'utf8'))).toEqual(contract);
  });
});

describe('the contract.d.ts type of a grouped list, laid out as prisma contract emit lays it out', () => {
  function rewrittenDts(grouped: Matrix): string {
    const root = emptyWorkDir();
    const listed = JSON.parse(contractOfTarget('postgres', {}, keysOf(grouped)));
    const { capabilities: _capabilities, ...withoutCapabilities } = listed;
    writeFileSync(
      join(root, 'contract.json'),
      JSON.stringify(
        {
          ...withoutCapabilities,
          requiredCapabilities: grouped,
          profileHash: computeProfileHashOfGroups(grouped),
        },
        null,
        2,
      ),
    );
    writeFileSync(
      join(root, 'contract.d.ts'),
      'export type Contract = {\n  readonly requiredCapabilities: { readonly db: {} };\n  readonly extensions: {};\n};\n',
    );
    const run = runScript(root);
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' });
    return readFileSync(join(root, 'contract.d.ts'), 'utf8');
  }

  function dtsWith(...typeLines: readonly string[]): string {
    return ['export type Contract = {', ...typeLines, '  readonly extensions: {};', '};', ''].join(
      '\n',
    );
  }

  it('writes one key as an array of that key', () => {
    expect(rewrittenDts({ db: { returning: true } })).toBe(
      dtsWith("  readonly requiredCapabilities: readonly 'db.returning'[];"),
    );
  });

  it('writes a few keys that do not fit beside the name on one line inside the parentheses', () => {
    expect(
      rewrittenDts({
        db: { distinctOn: true, jsonAgg: true, lateral: true, returning: true },
        conn: { interactiveTransactions: true },
      }),
    ).toBe(
      dtsWith(
        '  readonly requiredCapabilities: readonly (',
        "    'conn.interactiveTransactions' | 'db.distinctOn' | 'db.jsonAgg' | 'db.lateral' | 'db.returning'",
        '  )[];',
      ),
    );
  });

  it('writes many keys one to a line', () => {
    expect(
      rewrittenDts({
        db: {
          checkConstraint: true,
          distinctOn: true,
          jsonAgg: true,
          lateral: true,
          limit: true,
          orderBy: true,
          returning: true,
        },
        conn: { interactiveTransactions: true },
      }),
    ).toBe(
      dtsWith(
        '  readonly requiredCapabilities: readonly (',
        "    | 'conn.interactiveTransactions'",
        "    | 'db.checkConstraint'",
        "    | 'db.distinctOn'",
        "    | 'db.jsonAgg'",
        "    | 'db.lateral'",
        "    | 'db.limit'",
        "    | 'db.orderBy'",
        "    | 'db.returning'",
        '  )[];',
      ),
    );
  });
});

describe('a contract a development build wrote with no required capabilities, grouped as an empty object', () => {
  it('gets an empty list, typed as an array of no keys', () => {
    const root = emptyWorkDir();
    const listed = JSON.parse(contractOfTarget('postgres', {}, []));
    const { capabilities: _capabilities, ...withoutCapabilities } = listed;
    writeFileSync(
      join(root, 'contract.json'),
      JSON.stringify(
        {
          ...withoutCapabilities,
          requiredCapabilities: {},
          profileHash: computeProfileHashOfGroups({}),
        },
        null,
        2,
      ),
    );
    writeFileSync(
      join(root, 'contract.d.ts'),
      'export type Contract = {\n  readonly requiredCapabilities: {};\n  readonly extensions: {};\n};\n',
    );

    const run = runScript(root);

    expect({
      status: run.status,
      stderr: run.stderr,
      requiredCapabilities: JSON.parse(readFileSync(join(root, 'contract.json'), 'utf8'))
        .requiredCapabilities,
      dts: readFileSync(join(root, 'contract.d.ts'), 'utf8'),
    }).toEqual({
      status: 0,
      stderr: '',
      requiredCapabilities: [],
      dts: 'export type Contract = {\n  readonly requiredCapabilities: readonly never[];\n  readonly extensions: {};\n};\n',
    });
  });
});

describe('a contract already in the list form', () => {
  it('is left unchanged', () => {
    const root = emptyWorkDir();
    const required = ['conn.interactiveTransactions', 'db.returning'];
    const listed = JSON.parse(contractOfTarget('postgres', {}, required));
    const { capabilities: _capabilities, ...withoutCapabilities } = listed;
    const text = `${JSON.stringify({ ...withoutCapabilities, requiredCapabilities: required }, null, 2)}\n`;
    writeFileSync(join(root, 'contract.json'), text);
    expect({
      run: runScript(root),
      text: readFileSync(join(root, 'contract.json'), 'utf8'),
    }).toEqual({
      run: {
        status: 0,
        stdout: 'Every stored hash already has the value this release computes; nothing changed.\n',
        stderr: '',
      },
      text,
    });
  });
});

/** The profile hash a development build wrote for capabilities grouped by provider: the hash of the flags that are on. */
function computeProfileHashOfGroups(grouped: Matrix): string {
  const on = Object.fromEntries(
    Object.entries(grouped)
      .map(([namespace, flags]) => [
        namespace,
        Object.fromEntries(Object.entries(flags).filter(([, value]) => value)),
      ])
      .filter(([, flags]) => Object.keys(flags as object).length > 0)
      .sort(([a], [b]) => (String(a) < String(b) ? -1 : 1)),
  );
  return createHash('sha256')
    .update(JSON.stringify({ requiredCapabilities: sortDeep(on) }, null, 2))
    .digest('hex');
}

function sortDeep(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, child]) => [key, sortDeep(child)]),
  );
}
