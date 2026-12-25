/** What the runner does about views that a run breaks, over contract spaces: when it looks, what it signs, and which migration it names. The live tests run the same against both servers for the application alone. */
import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import type { SqlControlFamilyInstance } from '@internal/family-sql/control';
import { createMigrationPlan } from '@internal/family-sql/test';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { describe, expect, it } from 'vitest';
import type { MysqlPlanTargetDetails } from '../../src/core/migrations/planner-target-details';
import { createMysqlMigrationRunner } from '../../src/core/migrations/runner';

const BREAK = 'DROP TABLE helper';
const REPAIR = 'CREATE OR REPLACE VIEW helped AS SELECT 1 AS id';
const DENIED = "SELECT command denied to user 'u'@'%' for table 'helped'";
const FAIL = 'SELECT * FROM missing';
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
  state: 'readable' | 'broken' | 'unchecked' = 'readable',
  afterBreak: 'broken' | 'unchecked' = 'broken',
) {
  let now: typeof state = state;
  const sent: string[] = [];
  const signed: string[] = [];
  const driver = {
    familyId: 'sql',
    targetId: 'mysql',
    async query(sql: string) {
      sent.push(sql);
      if (sql === BREAK) now = afterBreak;
      if (sql === REPAIR) now = 'readable';
      if (sql === FAIL) throw new Error("Table 'missing' doesn't exist");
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
          helped: {
            name: 'helped',
            columns: {},
            ...(now === 'broken' ? { unreadable: REASON } : {}),
            ...(now === 'unchecked' ? { unchecked: DENIED } : {}),
          },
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
  return { signed, sent, result };
}

async function failureOf(...input: Parameters<typeof run>) {
  const { signed, sent, result } = await run(...input);
  if (result.ok) throw new Error('expected the run to fail');
  const { message, why = '', meta } = result.failure;
  return {
    signed,
    sent,
    message,
    why,
    space: meta.failingSpace,
    unchanged: meta.databaseUnchanged,
  };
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
      expect(failure.why).toContain(
        control === 'external'
          ? 'In the migration.ts of migration "app_1", add a'
          : 'so running the command again goes on',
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
    const failure = await failureOf(
      { ext: { sql: [] }, app: { control: 'observed', sql: [BREAK] } },
      'readable',
      'unchecked',
    );

    expect(failure).toMatchObject({
      signed: ['ext'],
      message: `Prisma can't tell whether \`helped\` works, so the database is not signed. ${DENIED}.`,
    });
    expect(failure.why).not.toContain('CREATE OR REPLACE VIEW');
  });

  it.each([
    ['observed', 'the next run goes on without a word about it: tell the owner'],
    ['external', 'do that with CREATE OR REPLACE VIEW `helped` AS SELECT ...'],
  ] as const)(
    'is named, where it is %s, by a run that stops for another reason',
    async (control, advice) => {
      const failure = await failureOf({
        ext: { sql: [] },
        app: { control, sql: [BREAK, FAIL] },
      });

      expect(failure.message).toContain(FAIL);
      expect(failure.why).toContain("Table 'missing' doesn't exist. This run has also broken");
      expect(failure.why).toContain(advice);
    },
  );

  it('is named too when an extension broke it before the application failed', async () => {
    const failure = await failureOf({
      ext: { sql: [BREAK] },
      app: { control: 'observed', sql: [FAIL] },
    });

    expect(failure.why).toContain('This run has also broken `helped`');
  });

  it('is not named by a run that broke none', async () => {
    const failure = await failureOf(
      { ext: { sql: [] }, app: { control: 'observed', sql: [FAIL] } },
      'broken',
    );

    expect(failure.why).not.toContain('helped');
  });

  it('is not blamed on a run that found it broken', async () => {
    const { signed } = await run(
      { ext: { sql: [] }, app: { control: 'observed', sql: ['SELECT 1'] } },
      'broken',
    );

    expect(signed).toEqual(['ext', 'app']);
  });
});

it('asks nothing about views for contracts that declare none', async () => {
  const { signed } = await run({ ext: { sql: [] }, app: { sql: [BREAK] } });

  expect(signed).toEqual(['ext', 'app']);
});

describe('a view that the server does not let Prisma look at', () => {
  it('stops the run before its first operation where it is external', async () => {
    const failure = await failureOf(
      { ext: { sql: ['SELECT 1'] }, app: { control: 'external', sql: [BREAK] } },
      'unchecked',
    );

    expect(failure).toMatchObject({ signed: [], unchanged: true });
    expect(failure.sent).not.toContain('SELECT 1');
    expect(failure.message).toContain('so the run has not started');
    expect(failure.why).toContain('the right to SELECT from the view');
  });

  it('does not stop it where it is observed', async () => {
    const { signed } = await run(
      { ext: { sql: [] }, app: { control: 'observed', sql: ['SELECT 1'] } },
      'unchecked',
    );

    expect(signed).toEqual(['ext', 'app']);
  });
});
