import type { SqlControlFamilyInstance } from '@internal/family-sql/control';
import { createMigrationPlan } from '@internal/family-sql/test';
import { DEFAULT_DATABASE_POLICIES } from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { InvariantError } from '@internal/utils/invariant-error';
import { structuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import type { MysqlPlanTargetDetails } from '../../src/core/migrations/planner-target-details';
import { createMysqlMigrationRunner } from '../../src/core/migrations/runner';

const HASH = 'sha256:destination';

interface RecorderOptions {
  readonly failExecute?: string;
  readonly throwOn?: (event: string) => Error | undefined;
}

function recorder(options: RecorderOptions = {}) {
  const events: string[] = [];
  const postchecksSeen = new Map<string, number>();
  const driver = {
    familyId: 'sql',
    targetId: 'mysql',
    async query(sql: string, params: readonly unknown[] = []) {
      if (sql.includes('information_schema.TABLES')) {
        return {
          rows: ['prisma_signatures', 'prisma_config', 'prisma_ledger']
            .filter((name) => params.includes(name))
            .map((name) => ({ name })),
        };
      }
      if (/^SELECT 1 FROM `\w+` LIMIT 0$/.test(sql)) return { rows: [] };
      if (
        sql.includes('information_schema.COLUMNS') ||
        sql.includes('FROM `prisma_signatures` WHERE')
      ) {
        return { rows: [{ result: '1' }] };
      }
      const name = sql.startsWith('SELECT GET_LOCK')
        ? 'GET_LOCK'
        : sql.startsWith('SELECT RELEASE_LOCK')
          ? 'RELEASE_LOCK'
          : sql.startsWith('SELECT VERSION()')
            ? 'VERSION'
            : sql;
      events.push(name);
      const thrown = options.throwOn?.(name);
      if (thrown !== undefined) throw thrown;
      if (name === 'GET_LOCK') return { rows: [{ acquired: '1' }] };
      if (name === 'VERSION') return { rows: [{ version: '8.4.3' }] };
      if (sql.startsWith('POST')) {
        const seen = (postchecksSeen.get(sql) ?? 0) + 1;
        postchecksSeen.set(sql, seen);
        return { rows: [{ result: seen === 1 ? '0' : '1' }] };
      }
      if (sql === `EXEC ${options.failExecute}`) {
        throw Object.assign(new Error('DDL failed'), { errno: 1064 });
      }
      return { rows: [{ result: '1' }] };
    },
    async close() {},
  } as unknown as SqlControlDriverInstance<'mysql'>;
  const family = {
    async readSignature() {
      events.push('readSignature');
      const thrown = options.throwOn?.('readSignature');
      if (thrown !== undefined) throw thrown;
      return null;
    },
    async introspect() {
      events.push('introspect');
      const thrown = options.throwOn?.('introspect');
      if (thrown !== undefined) throw thrown;
      return {};
    },
    verifySchema() {
      events.push('verifySchema');
      return { ok: true };
    },
    async initSignature({ space }: { space: string }) {
      events.push(`initSignature ${space}`);
    },
    async writeLedgerEntry({ space }: { space: string }) {
      events.push(`writeLedgerEntry ${space}`);
      const thrown = options.throwOn?.(`writeLedgerEntry ${space}`);
      if (thrown !== undefined) throw thrown;
    },
  } as unknown as SqlControlFamilyInstance;
  return { events, driver, family };
}

function planFor(space: string) {
  return createMigrationPlan<MysqlPlanTargetDetails>({
    targetId: 'mysql',
    spaceId: space,
    origin: null,
    destination: { storageHash: HASH },
    operations: [
      {
        id: `table.${space}`,
        label: `Create table ${space}`,
        operationClass: 'additive',
        target: { id: 'mysql', details: { objectType: 'table' as const, name: space } },
        precheck: [{ description: 'absent', sql: `PRE ${space}` }],
        execute: [{ description: 'create', sql: `EXEC ${space}` }],
        postcheck: [{ description: 'present', sql: `POST ${space}` }],
      },
    ],
    providedInvariants: [],
  });
}

function run(recorded: ReturnType<typeof recorder>, spaces: readonly string[]) {
  return createMysqlMigrationRunner(recorded.family).execute({
    driver: recorded.driver,
    perSpaceOptions: spaces.map((space) => ({
      space,
      plan: planFor(space),
      driver: recorded.driver,
      destinationContract: {
        storage: { storageHash: HASH, namespaces: {} },
        requiredCapabilities: [],
      } as never,
      policy: { allowedOperationClasses: ['additive'] },
      frameworkComponents: [],
      migrationEdges: [
        {
          from: 'sha256:empty',
          to: HASH,
          dirName: `m-${space}`,
          migrationHash: 'sha256:m',
          operationCount: 1,
        } as never,
      ],
    })),
  });
}

describe('the MySQL migration runner', () => {
  it('reads the server version, then applies, verifies and marks each space in turn, holding the signature lock throughout', async () => {
    const recorded = recorder();
    const result = await run(recorded, ['ext', 'app']);
    expect({ ok: result.ok, events: recorded.events }).toEqual({
      ok: true,
      events: [
        'GET_LOCK',
        'VERSION',
        'readSignature',
        'POST ext',
        'PRE ext',
        'EXEC ext',
        'POST ext',
        'introspect',
        'verifySchema',
        'START TRANSACTION',
        'writeLedgerEntry ext',
        'initSignature ext',
        'COMMIT',
        'readSignature',
        'POST app',
        'PRE app',
        'EXEC app',
        'POST app',
        'introspect',
        'verifySchema',
        'START TRANSACTION',
        'writeLedgerEntry app',
        'initSignature app',
        'COMMIT',
        'RELEASE_LOCK',
      ],
    });
  });

  it('stops at a failed space, names it, says the space before it changed the database, and releases the lock', async () => {
    const recorded = recorder({ failExecute: 'app' });
    const result = await run(recorded, ['ext', 'app']);
    expect({
      failure: failureFacts(result),
      last: recorded.events.slice(-2),
      marked: recorded.events.filter((event) => event.startsWith('initSignature')),
    }).toEqual({
      failure: {
        code: 'MIGRATION.EXECUTION_FAILED',
        failingSpace: 'app',
        databaseUnchanged: false,
      },
      last: ['EXEC app', 'RELEASE_LOCK'],
      marked: ['initSignature ext'],
    });
  });

  it('says a failure in the first space before it ran anything changed nothing', async () => {
    const recorded = recorder({ failExecute: 'ext' });
    expect(failureFacts(await run(recorded, ['ext']))).toEqual({
      code: 'MIGRATION.EXECUTION_FAILED',
      failingSpace: 'ext',
      databaseUnchanged: true,
    });
  });
});

function failureFacts(result: Awaited<ReturnType<typeof run>>) {
  return result.ok
    ? undefined
    : {
        code: result.failure.code,
        failingSpace: result.failure.meta.failingSpace,
        databaseUnchanged: result.failure.meta.databaseUnchanged,
      };
}

const connectionLost = () =>
  Object.assign(new Error('Connection lost'), { code: 'DRIVER.NOT_CONNECTED' });

const connectionReset = () => Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });

describe('the MySQL migration runner, when something throws', () => {
  it('keeps the failure of the apply when releasing the lock fails too', async () => {
    const recorded = recorder({
      failExecute: 'ext',
      throwOn: (event) => (event === 'RELEASE_LOCK' ? connectionLost() : undefined),
    });
    expect(failureFacts(await run(recorded, ['ext']))).toEqual({
      code: 'MIGRATION.EXECUTION_FAILED',
      failingSpace: 'ext',
      databaseUnchanged: true,
    });
  });

  it('reports a failed release when the apply succeeded', async () => {
    const recorded = recorder({
      throwOn: (event) => (event === 'RELEASE_LOCK' ? connectionLost() : undefined),
    });
    await expect(run(recorded, ['ext'])).rejects.toThrow('Connection lost');
  });

  it.each([
    ['a check query of the second space', 'POST app', ['ext', 'app'], 1],
    ['introspection after the second space ran', 'introspect', ['ext', 'app'], 2],
    ['the ledger insert of the second space', 'writeLedgerEntry app', ['ext', 'app'], 1],
    ['the commit of a space that ran', 'COMMIT', ['app'], 1],
  ] as const)(
    'turns an error thrown by %s into a failure of that space, and releases the lock',
    async (_name, thrower, spaces, throwAt) => {
      let seen = 0;
      const recorded = recorder({
        throwOn: (event) => {
          if (event !== thrower) return undefined;
          seen += 1;
          return seen === throwAt ? connectionReset() : undefined;
        },
      });
      const result = await run(recorded, spaces);
      expect({
        failure: failureFacts(result),
        errorCode: result.ok ? undefined : result.failure.meta['errorCode'],
        released: recorded.events.at(-1),
      }).toEqual({
        failure: {
          code: 'MIGRATION.EXECUTION_FAILED',
          failingSpace: 'app',
          databaseUnchanged: false,
        },
        errorCode: 'ECONNRESET',
        released: 'RELEASE_LOCK',
      });
    },
  );

  it('rethrows a structured error with its own code, fix and docs link, naming the space and whether the database changed', async () => {
    const corrupt = structuredError('CONTRACT.SIGNATURE_ROW_CORRUPT', 'Signature row is corrupt', {
      fix: 'Delete the row, then run db sign.',
      docsUrl: 'https://pris.ly/signature',
      meta: { spaceId: 'app' },
    });
    let reads = 0;
    const recorded = recorder({
      throwOn: (event) => (event === 'readSignature' && ++reads === 2 ? corrupt : undefined),
    });
    const thrown = await run(recorded, ['ext', 'app']).catch((error: unknown) => error);
    expect({
      same: thrown === corrupt,
      code: corrupt.code,
      fix: corrupt.fix,
      docsUrl: corrupt.docsUrl,
      meta: corrupt.meta,
      released: recorded.events.at(-1),
    }).toEqual({
      same: true,
      code: 'CONTRACT.SIGNATURE_ROW_CORRUPT',
      fix: 'Delete the row, then run db sign.',
      docsUrl: 'https://pris.ly/signature',
      meta: { spaceId: 'app', failingSpace: 'app', databaseUnchanged: false },
      released: 'RELEASE_LOCK',
    });
  });

  it('rethrows an internal error as it is', async () => {
    const bug = new InvariantError('broken invariant');
    const recorded = recorder({ throwOn: (event) => (event === 'introspect' ? bug : undefined) });
    await expect(run(recorded, ['app'])).rejects.toBe(bug);
  });

  it('counts a run that records only the policies as a change, so a later failing space does not say the database is unchanged', async () => {
    const recorded = recorder({ failExecute: 'ext' });
    const family = {
      ...recorded.family,
      async readSignature({ space }: { space: string }) {
        recorded.events.push('readSignature');
        return space === 'app'
          ? {
              storageHash: HASH,
              profileHash: HASH,
              updatedAt: new Date(0),
              invariants: [],
            }
          : null;
      },
      async recordDatabasePolicies() {
        recorded.events.push('recordDatabasePolicies');
      },
    } as unknown as SqlControlFamilyInstance;
    const options = (space: string, plan: ReturnType<typeof planFor>) => ({
      space,
      plan,
      driver: recorded.driver,
      destinationContract: {
        storage: { storageHash: HASH, namespaces: {} },
        requiredCapabilities: [],
      } as never,
      policy: { allowedOperationClasses: ['additive' as const] },
      frameworkComponents: [],
      migrationEdges: [
        buildFabricatedMigrationEdge({
          currentSignatureStorageHash: plan.origin?.storageHash,
          destinationStorageHash: HASH,
          operationCount: plan.operations.length,
        }),
      ],
    });
    const selfEdge = createMigrationPlan<MysqlPlanTargetDetails>({
      targetId: 'mysql',
      spaceId: 'app',
      origin: { storageHash: HASH },
      destination: { storageHash: HASH },
      operations: [],
      providedInvariants: [],
    });

    const result = await createMysqlMigrationRunner(family).execute({
      driver: recorded.driver,
      perSpaceOptions: [
        { ...options('app', selfEdge), databasePolicies: DEFAULT_DATABASE_POLICIES },
        options('ext', planFor('ext')),
      ],
    });

    expect({
      recorded: recorded.events.includes('recordDatabasePolicies'),
      failure: result.ok ? undefined : result.failure.meta,
    }).toMatchObject({
      recorded: true,
      failure: { failingSpace: 'ext', databaseUnchanged: false },
    });
  });

  it('does not say the database is unchanged when the commit of a policies-only run fails, since the server may have committed it', async () => {
    const recorded = recorder({
      throwOn: (event) =>
        event === 'COMMIT' ? new Error('connection lost during COMMIT') : undefined,
    });
    const family = {
      ...recorded.family,
      async readSignature({ space }: { space: string }) {
        recorded.events.push('readSignature');
        return space === 'app'
          ? {
              storageHash: HASH,
              profileHash: HASH,
              updatedAt: new Date(0),
              invariants: [],
            }
          : null;
      },
      async recordDatabasePolicies() {
        recorded.events.push('recordDatabasePolicies');
      },
    } as unknown as SqlControlFamilyInstance;
    const options = (space: string, plan: ReturnType<typeof planFor>) => ({
      space,
      plan,
      driver: recorded.driver,
      destinationContract: {
        storage: { storageHash: HASH, namespaces: {} },
        requiredCapabilities: [],
      } as never,
      policy: { allowedOperationClasses: ['additive' as const] },
      frameworkComponents: [],
      migrationEdges: [
        buildFabricatedMigrationEdge({
          currentSignatureStorageHash: plan.origin?.storageHash,
          destinationStorageHash: HASH,
          operationCount: plan.operations.length,
        }),
      ],
    });
    const selfEdge = createMigrationPlan<MysqlPlanTargetDetails>({
      targetId: 'mysql',
      spaceId: 'app',
      origin: { storageHash: HASH },
      destination: { storageHash: HASH },
      operations: [],
      providedInvariants: [],
    });

    const result = await createMysqlMigrationRunner(family).execute({
      driver: recorded.driver,
      perSpaceOptions: [
        { ...options('app', selfEdge), databasePolicies: DEFAULT_DATABASE_POLICIES },
      ],
    });

    expect({
      recorded: recorded.events.includes('recordDatabasePolicies'),
      failure: result.ok ? undefined : result.failure.meta,
    }).toMatchObject({
      recorded: true,
      failure: { failingSpace: 'app', databaseUnchanged: false },
    });
  });
});
