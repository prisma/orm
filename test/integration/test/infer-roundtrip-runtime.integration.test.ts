/**
 * Infer -> Emit Round-Trip Fidelity — runtime half (TML-3037).
 *
 * `cli-journeys/infer-roundtrip-fidelity.e2e.test.ts` drives infer -> emit ->
 * `db verify --schema-only`, but neither `contract emit` nor `db verify`
 * builds an `ExecutionContext` — codec parameterization and decode behavior
 * are only observable here. Each scenario infers + emits a real contract from
 * a live database, then builds a real `ExecutionContext`/runtime against it
 * (`createDevDatabase`, a real driver, no CLI mocking).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import postgresAdapter from '@internal/adapter-postgres/runtime';
import type { Contract } from '@internal/contract/types';
import postgresDriver from '@internal/driver-postgres/runtime';
import { instantiateExecutionStack } from '@internal/framework-components/execution-stack';
import { Ea_PostgresRuntimeImpl } from '@internal/postgres/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import { Collection } from '@internal/sql-orm-client';
import { createExecutionContext, createSqlExecutionStack } from '@internal/sql-runtime';
import postgresTarget, { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { Client } from 'pg';
import stripAnsi from 'strip-ansi';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTempDir } from './utils/cli-test-helpers';
import {
  type JourneyContext,
  runContractEmit,
  runContractInfer,
  setupJourney,
} from './utils/journey-test-helpers';

function readEmittedContract(ctx: JourneyContext): Contract<SqlStorage> {
  // The db-connected PSL journey config emits `contract.json` at the test
  // dir root (not under `ctx.outputDir`) — same path native-enum-adoption's
  // `readEmittedContractJson` reads from.
  const raw: unknown = JSON.parse(readFileSync(join(ctx.testDir, 'contract.json'), 'utf-8'));
  return new PostgresContractSerializer().deserializeContract(raw);
}

async function inferAndEmit(
  connectionString: string,
  createTempDir: () => string,
): Promise<JourneyContext> {
  const ctx: JourneyContext = setupJourney({
    connectionString,
    createTempDir,
    contractMode: 'psl',
  });
  const infer = await runContractInfer(ctx);
  if (infer.exitCode !== 0) {
    throw new Error(`contract infer failed:\n${stripAnsi(infer.stderr)}`);
  }
  const emit = await runContractEmit(ctx);
  if (emit.exitCode !== 0) {
    throw new Error(`contract emit failed:\n${stripAnsi(emit.stderr)}\n${stripAnsi(emit.stdout)}`);
  }
  return ctx;
}

async function withRuntime(
  contract: Contract<SqlStorage>,
  connectionString: string,
  use: (session: {
    readonly runtime: Ea_PostgresRuntimeImpl;
    readonly context: ReturnType<typeof createExecutionContext>;
    readonly client: Client;
  }) => Promise<void>,
): Promise<void> {
  const stack = createSqlExecutionStack({
    target: postgresTarget,
    adapter: postgresAdapter,
    driver: postgresDriver,
  });
  const context = createExecutionContext({ contract, stack });
  const stackInstance = instantiateExecutionStack(stack);
  const adapter = stackInstance.adapter;
  const driver = stackInstance.driver;
  if (!adapter || !driver) {
    throw new Error('Adapter or driver descriptor missing from execution stack');
  }
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await driver.connect({ kind: 'pgClient', client, ownedByDriver: false });
    const runtime = new Ea_PostgresRuntimeImpl({
      context,
      adapter,
      driver,
      closeRefusal: undefined,
    });
    try {
      await use({ runtime, context, client });
    } finally {
      await runtime.close();
    }
  } finally {
    await client.end();
  }
}

withTempDir(({ createTempDir }) => {
  describe('Runtime: unbounded numeric crashes ExecutionContext construction', () => {
    let database: Awaited<ReturnType<typeof createDevDatabase>>;

    beforeAll(async () => {
      database = await createDevDatabase();
      await withClient(database.connectionString, (client) =>
        client.query(`
          CREATE TABLE amount_probe (
            id int4 PRIMARY KEY,
            amount numeric
          );
        `),
      );
    }, timeouts.spinUpPpgDev);

    afterAll(async () => {
      if (database) await database.close();
    }, timeouts.spinUpPpgDev);

    it(
      'an unbounded numeric column emits cleanly and builds an ExecutionContext',
      async () => {
        const ctx = await inferAndEmit(database.connectionString, createTempDir);
        const contract = readEmittedContract(ctx);

        let constructionError: unknown;
        try {
          createExecutionContext({
            contract,
            stack: createSqlExecutionStack({ target: postgresTarget, adapter: postgresAdapter }),
          });
        } catch (error) {
          constructionError = error;
        }
        expect(
          constructionError,
          'createExecutionContext should accept an unbounded numeric column',
        ).toBeUndefined();
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('Runtime: a hand-authored bare Decimal field builds an ExecutionContext', () => {
    let database: Awaited<ReturnType<typeof createDevDatabase>>;

    beforeAll(async () => {
      database = await createDevDatabase();
    }, timeouts.spinUpPpgDev);

    afterAll(async () => {
      if (database) await database.close();
    }, timeouts.spinUpPpgDev);

    it(
      '"amount Decimal" emits cleanly and builds an ExecutionContext',
      async () => {
        const ctx: JourneyContext = setupJourney({
          connectionString: database.connectionString,
          createTempDir,
          contractMode: 'psl',
        });
        writeFileSync(
          join(ctx.testDir, 'contract.prisma'),
          [
            '// use prisma-8',
            '',
            'model AmountProbe {',
            '  id     Int     @id',
            '  amount Decimal',
            '',
            '  @@map("amount_probe")',
            '}',
            '',
          ].join('\n'),
        );

        const emit = await runContractEmit(ctx);
        if (emit.exitCode !== 0) {
          throw new Error(
            `contract emit failed:\n${stripAnsi(emit.stderr)}\n${stripAnsi(emit.stdout)}`,
          );
        }
        const contract = readEmittedContract(ctx);

        let constructionError: unknown;
        try {
          createExecutionContext({
            contract,
            stack: createSqlExecutionStack({ target: postgresTarget, adapter: postgresAdapter }),
          });
        } catch (error) {
          constructionError = error;
        }
        expect(
          constructionError,
          'createExecutionContext should accept a bare Decimal field',
        ).toBeUndefined();
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('Runtime: inferred date and time columns decode as the convenience defaults read them, in both top-level select and include()', () => {
    let database: Awaited<ReturnType<typeof createDevDatabase>>;

    beforeAll(async () => {
      database = await createDevDatabase();
      await withClient(database.connectionString, (client) =>
        client.query(`
          CREATE TABLE owner (
            id int4 PRIMARY KEY
          );
          CREATE TABLE record (
            id int4 PRIMARY KEY,
            owner_id int4 NOT NULL REFERENCES owner(id),
            noted_on date NOT NULL,
            logged_at timestamp(3) NOT NULL,
            seen_at timestamptz NOT NULL,
            opens_at time NOT NULL
          );
          INSERT INTO owner (id) VALUES (1);
          INSERT INTO record (id, owner_id, noted_on, logged_at, seen_at, opens_at)
            VALUES (1, 1, '2024-01-15', '2024-01-15 10:00:00.5', '2024-01-15 10:00:00+00', '08:30:00');
        `),
      );
    }, timeouts.spinUpPpgDev);

    afterAll(async () => {
      if (database) await database.close();
    }, timeouts.spinUpPpgDev);

    it(
      'top-level select and include() both decode the date and time columns, in any session time zone, and refuse another DateStyle',
      async () => {
        const ctx = await inferAndEmit(database.connectionString, createTempDir);
        const contract = readEmittedContract(ctx);
        const stored = {
          notedOn: '2024-01-15',
          loggedAt: new Date('2024-01-15T10:00:00.500Z'),
          seenAt: new Date('2024-01-15T10:00:00Z'),
          opensAt: '08:30:00',
        };

        await withRuntime(
          contract,
          database.connectionString,
          async ({ runtime, context, client }) => {
            const records = new Collection({ runtime, context }, 'Record', {
              namespaceId: 'public',
            });
            const owners = new Collection({ runtime, context }, 'Owner', {
              namespaceId: 'public',
            });
            const flat = () =>
              records.select('id', 'notedOn', 'loggedAt', 'seenAt', 'opensAt').all();
            const included = () =>
              owners
                .select('id')
                // `contract` is a dynamically-introspected `Contract<SqlStorage>`
                // with no literal domain shape (it doesn't exist until this test
                // runs infer + emit), so `include`'s relation-name type inference
                // has nothing to key off; test files are exempt from the
                // no-bare-casts rule.
                .include('records' as never, (record) =>
                  record.select('notedOn', 'loggedAt', 'seenAt', 'opensAt'),
                )
                .all();
            const expected = {
              flat: [{ id: 1, ...stored }],
              included: [{ id: 1, records: [stored] }],
            };

            expect({ flat: await flat(), included: await included() }).toEqual(expected);

            await client.query("SET TimeZone = 'Asia/Tokyo'");
            expect({ flat: await flat(), included: await included() }).toEqual(expected);

            await client.query("SET DateStyle = 'German, DMY'");
            const refusal = { code: 'RUNTIME.DATE_STYLE_NOT_ISO' };
            await expect(flat()).rejects.toMatchObject(refusal);
            await expect(included()).rejects.toMatchObject({
              code: 'RUNTIME.DECODE_FAILED',
              cause: refusal,
            });
          },
        );
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('Runtime: a timestamp column whose default a Date cannot hold', () => {
    let database: Awaited<ReturnType<typeof createDevDatabase>>;

    beforeAll(async () => {
      database = await createDevDatabase();
      await withClient(database.connectionString, (client) =>
        client.query(`
          CREATE TABLE horizon (
            id int4 PRIMARY KEY,
            ends_at timestamp(3) NOT NULL DEFAULT 'infinity',
            began_at timestamptz NOT NULL DEFAULT '-infinity'
          );
          INSERT INTO horizon (id) VALUES (1);
        `),
      );
    }, timeouts.spinUpPpgDev);

    afterAll(async () => {
      if (database) await database.close();
    }, timeouts.spinUpPpgDev);

    it(
      'reads a row created with the default, which infer types as a string',
      async () => {
        const ctx = await inferAndEmit(database.connectionString, createTempDir);
        const contract = readEmittedContract(ctx);
        await withRuntime(contract, database.connectionString, async ({ runtime, context }) => {
          const horizons = new Collection({ runtime, context }, 'Horizon', {
            namespaceId: 'public',
          });
          expect(await horizons.select('id', 'endsAt', 'beganAt').all()).toEqual([
            { id: 1, endsAt: 'infinity', beganAt: '-infinity' },
          ]);
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
