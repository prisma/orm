/** What the runner does about views that a run breaks, over contract spaces: when it looks, what it signs, and which migration it names. The live tests run the same against both servers for the application alone. */
import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import type { SqlControlFamilyInstance } from '@internal/family-sql/control';
import { createMigrationPlan } from '@internal/family-sql/test';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { describe, expect, it } from 'vitest';
import type { MysqlPlanTargetDetails } from '../../src/core/migrations/planner-target-details';
import { createMysqlMigrationRunner } from '../../src/core/migrations/runner';
import { viewReadFailureReason } from '../../src/core/server-errors';

const BREAK = 'DROP TABLE helper';
const REPAIR = 'CREATE OR REPLACE VIEW helped AS SELECT 1 AS id';
const REASON = "View 'db.helped' references invalid table(s)";

interface Space {
  readonly control?: 'external' | 'observed';
  readonly sql: readonly string[];
  /** The directory of its migration; empty for what `db update` plans. */
  readonly directory?: string;
}

/** Runs an extension and then the application, on a database where a view `helped` reads the table `helper`. */
async function run(
  spaces: { readonly ext: Space; readonly app: Space },
  brokenBefore = false,
  reason = REASON,
) {
  let broken = brokenBefore;
  const signed: string[] = [];
  const driver = {
    familyId: 'sql',
    targetId: 'mysql',
    async query(sql: string) {
      if (sql === BREAK) broken = true;
      if (sql === REPAIR) broken = false;
      if (sql.startsWith('SELECT GET_LOCK')) return { rows: [{ acquired: '1' }] };
      if (sql.startsWith('SELECT VERSION()')) return { rows: [{ version: '8.4.3' }] };
      return { rows: [{ result: '1' }] };
    },
    async close() {},
  } as unknown as SqlControlDriverInstance<'mysql'>;
  const family = {
    readSignature: async () => null,
    introspect: async () =>
      new SqlSchemaIR({
        tables: {},
        views: {
          helped: { name: 'helped', columns: {}, ...(broken ? { unreadable: reason } : {}) },
        },
      }),
    verifySchema: () => ({ ok: true }),
    initSignature: async ({ space }: { space: string }) => {
      signed.push(space);
    },
    writeLedgerEntry: async () => {},
  } as unknown as SqlControlFamilyInstance;
  const result = await createMysqlMigrationRunner(family).execute({
    driver,
    perSpaceOptions: Object.entries(spaces).map(([space, { control, sql, directory }]) => {
      const storageHash = `sha256:${space}`;
      return {
        space,
        driver,
        plan: createMigrationPlan<MysqlPlanTargetDetails>({
          targetId: 'mysql',
          spaceId: space,
          origin: null,
          destination: { storageHash },
          operations: sql.map((statement) => ({
            id: statement,
            label: statement,
            operationClass: 'additive',
            target: { id: 'mysql' },
            precheck: [],
            execute: [{ description: statement, sql: statement }],
            postcheck: [],
          })),
          providedInvariants: [],
        }),
        destinationContract: {
          storage: {
            storageHash,
            namespaces: {
              [UNBOUND_NAMESPACE_ID]: {
                entries: control === undefined ? {} : { view: { helped: { control } } },
              },
            },
          },
          requiredCapabilities: [],
        } as never,
        policy: { allowedOperationClasses: ['additive'] },
        frameworkComponents: [],
        migrationEdges: [
          {
            from: 'sha256:empty',
            to: storageHash,
            dirName: directory ?? `${space}_1`,
            migrationHash: 'sha256:m',
            operationCount: sql.length,
          } as never,
        ],
      };
    }),
  });
  return { signed, result };
}

async function failureOf(...input: Parameters<typeof run>) {
  const { signed, result } = await run(...input);
  if (result.ok) throw new Error('expected the run to fail');
  const { message, why = '', meta } = result.failure;
  return { signed, message, why, space: meta.failingSpace, unchanged: meta.databaseUnchanged };
}

describe('a view that a run breaks', () => {
  it.each(['external', 'observed'] as const)(
    'fails the application, whose %s view it is, before its signature',
    async (control) => {
      const failure = await failureOf({ ext: { sql: [] }, app: { control, sql: [BREAK] } });

      expect(failure).toMatchObject({
        message: `The run leaves a view that can't be read. ${REASON}.`,
        signed: ['ext'],
        space: 'app',
        unchanged: false,
      });
      expect(failure.why).toContain('In the migration.ts of migration "app_1", add a');
      expect(failure.why.includes('The contract marks the view observed')).toBe(
        control === 'observed',
      );
    },
  );

  it('by an extension leaves the extension signed, and the application, which declares it, not', async () => {
    const failure = await failureOf({
      ext: { sql: [BREAK] },
      app: { control: 'external', sql: ['SELECT 1'] },
    });

    expect(failure).toMatchObject({ signed: ['ext'], space: 'app' });
    expect(failure.why).toContain('In the migration.ts of the migration that breaks it, add a');
    expect(failure.why).toContain('If it is the migration of an extension');
  });

  it('by an extension passes where the application gives the view other SQL', async () => {
    const { signed, result } = await run({
      ext: { sql: [BREAK] },
      app: { control: 'external', sql: [REPAIR] },
    });

    expect(result.ok).toBe(true);
    expect(signed).toEqual(['ext', 'app']);
  });

  it('of an extension by the application leaves the application unsigned', async () => {
    const failure = await failureOf({
      ext: { control: 'external', sql: [] },
      app: { sql: [BREAK] },
    });

    expect(failure).toMatchObject({ signed: ['ext'], space: 'app' });
  });

  it.each([
    ['the application', { sql: [] }, { sql: [BREAK] }],
    ['an extension', { sql: [BREAK] }, { sql: [] }],
  ])('by %s under db update names no migration', async (_what, ext, app) => {
    const failure = await failureOf({
      ext,
      app: { ...app, control: 'external', directory: '' },
    });

    expect(failure.why).toContain('yourself; then run this command again');
    expect(failure.why).not.toContain('migration');
  });

  it('is told from one that the server no longer lets Prisma look at', async () => {
    const unknown = viewReadFailureReason(
      Object.assign(new Error("Can't create more than max_prepared_stmt_count statements"), {
        errno: 1461,
      }),
    );
    const failure = await failureOf(
      { ext: { sql: [] }, app: { control: 'observed', sql: [BREAK] } },
      false,
      unknown,
    );

    expect(failure).toMatchObject({
      signed: ['ext'],
      message: `Prisma can't check whether this run broke \`helped\`. ${unknown}.`,
    });
    expect(failure.why).toContain('if the server has reached max_prepared_stmt_count, raise that');
    expect(failure.why).not.toContain('CREATE OR REPLACE VIEW');
  });

  it('is not blamed on a run that found it broken', async () => {
    const { signed } = await run(
      { ext: { sql: [] }, app: { control: 'observed', sql: ['SELECT 1'] } },
      true,
    );

    expect(signed).toEqual(['ext', 'app']);
  });
});

it('asks nothing about views for contracts that declare none', async () => {
  const { signed } = await run({ ext: { sql: [] }, app: { sql: [BREAK] } });

  expect(signed).toEqual(['ext', 'app']);
});
