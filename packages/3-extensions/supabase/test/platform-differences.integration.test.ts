import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgresAdapter from '@internal/adapter-postgres/control';
import { createControlClient } from '@internal/cli/control-api';
import postgresDriverDescriptor from '@internal/driver-postgres/control';
import sql from '@internal/family-sql/control';
import { emitContractSpaceArtifacts } from '@internal/migration-tools/spaces';
import {
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
  rel,
} from '@internal/postgres/contract-builder';
import postgres from '@internal/target-postgres/control';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import type { Client } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AuthUser } from '../src/exports/contract';
import supabasePack from '../src/exports/pack';
import { applyHostedChanges } from './fixtures/supabase-reference/apply-hosted-changes';
import { setUpSupabaseMockSchema } from './fixtures/supabase-reference/set-up-mock-schema';

const invocation = { cwd: process.cwd(), configPath: undefined, dbGiven: false };
const pgUuid = { codecId: 'pg/uuid@1', dataType: 'pg/uuid', nullable: false } as const;
const serializer = new PostgresContractSerializer();

function buildAppContract() {
  const Profile = model('Profile', {
    fields: { id: field.column(pgUuid).id(), userId: field.column(pgUuid).unique() },
    relations: { user: rel.belongsTo(AuthUser, { from: 'userId', to: 'id' }) },
  }).sql(({ cols, constraints }) => ({
    table: 'profile',
    foreignKeys: [constraints.foreignKey(cols.userId, AuthUser.refs.id, { onDelete: 'cascade' })],
  }));
  return defineContract({
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { supabase: supabasePack },
    models: { Profile },
  });
}

describe("differences in Supabase's own tables", () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let migrationsDir: string;

  beforeEach(async () => {
    database = await createDevDatabase();
    migrationsDir = await mkdtemp(join(tmpdir(), 'platform-differences-'));
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    if (database) await database.close();
    if (migrationsDir) await rm(migrationsDir, { recursive: true, force: true });
  }, timeouts.spinUpPpgDev);

  async function writeSpaces(appContractJson: unknown, appStorageHash: string) {
    const space = supabasePack.contractSpace;
    if (!space) throw new Error('supabasePack must declare a contractSpace');
    await emitContractSpaceArtifacts(migrationsDir, 'supabase', {
      contract: space.contractJson,
      contractDts: '// supabase\n',
      headRef: { hash: space.headRef.hash, invariants: [...space.headRef.invariants] },
    });
    await emitContractSpaceArtifacts(migrationsDir, 'app', {
      contract: appContractJson,
      contractDts: '// app\n',
      headRef: { hash: appStorageHash, invariants: [] },
    });
  }

  /** Runs `db init` on a Supabase database, applies `change`, then runs `db verify` and `db sign`. */
  async function initThenCheck(options: {
    readonly before?: (client: Client) => Promise<void>;
    readonly change?: string;
    readonly strict?: boolean;
  }) {
    const url = database.connectionString;
    await withClient(url, async (client) => {
      await setUpSupabaseMockSchema(client);
      await options.before?.(client);
    });
    const appContract = buildAppContract();
    const contractJson = serializer.serializeContract(appContract);
    const contract = serializer.deserializeContract(contractJson);
    await writeSpaces(contractJson, String(appContract.storage.storageHash));

    const client = createControlClient({
      family: sql,
      target: postgres,
      adapter: postgresAdapter,
      driver: postgresDriverDescriptor,
      extensions: [supabasePack],
    });
    try {
      await client.connect(url);
      const init = (
        await client.dbInit({ invocation, contract: contractJson, mode: 'apply', migrationsDir })
      ).assertOk();
      const { change } = options;
      if (change !== undefined) {
        await withClient(url, async (pg) => {
          await pg.query(change);
        });
      }
      const verified = (
        await client.dbVerify({
          contract,
          migrationsDir,
          strict: options.strict ?? false,
          skipSchema: false,
          skipSignature: false,
        })
      ).assertOk();
      const signed = (await client.dbSign({ contract, invocation, migrationsDir })).assertOk();
      return {
        supabaseOperations: init.perSpace?.find(({ spaceId }) => spaceId === 'supabase')
          ?.operations,
        verify: Object.fromEntries(
          [...verified.schemaResults].map(([space, result]) => [
            space,
            {
              ok: result.ok,
              failures: result.schema.issues.map(({ path }) => path.join('/')),
              warnings: (result.schema.warnings?.issues ?? []).map(({ path }) => path.join('/')),
            },
          ]),
        ),
        sign: Object.fromEntries(signed.spaces.map(({ space, status }) => [space, status])),
      };
    } finally {
      await client.close();
    }
  }

  const clean = { ok: true, failures: [], warnings: [] };
  const timeout = timeouts.spinUpPpgDev * 3;

  it(
    'the captured schema gives no warnings',
    async () => {
      expect(await initThenCheck({})).toEqual({
        supabaseOperations: [],
        verify: { app: clean, supabase: clean },
        sign: { app: 'unchanged', supabase: 'unchanged' },
      });
    },
    timeout,
  );

  it(
    'tables, indexes and enum values Supabase changed since are warnings, and db sign accepts both spaces',
    async () => {
      const result = await initThenCheck({ before: applyHostedChanges });

      expect(result).toEqual({
        supabaseOperations: [],
        verify: {
          app: clean,
          supabase: { ok: true, failures: [], warnings: expect.any(Array) },
        },
        sign: { app: 'unchanged', supabase: 'unchanged' },
      });
      expect(result.verify['supabase']?.warnings).toEqual(
        expect.arrayContaining([
          'database/storage/iceberg_tables',
          'database/storage/iceberg_namespaces',
          'database/storage/objects/index:bucketid_objname',
          expect.stringContaining('factor_type'),
        ]),
      );
    },
    timeout,
  );

  const OWN_POLICY =
    'CREATE POLICY own_files ON storage.objects FOR SELECT TO authenticated USING (owner_id = auth.uid()::text)';

  it(
    "the application's own policy on storage.objects is not reported",
    async () => {
      const { verify } = await initThenCheck({ change: OWN_POLICY });

      expect(verify).toEqual({ app: clean, supabase: clean });
    },
    timeout,
  );

  it(
    "strict mode warns about the application's own policy on storage.objects",
    async () => {
      const { verify } = await initThenCheck({ change: OWN_POLICY, strict: true });

      expect(verify['supabase']).toEqual({
        ok: true,
        failures: [],
        warnings: expect.arrayContaining([expect.stringContaining('storage/objects/own_files')]),
      });
    },
    timeout,
  );

  it(
    "an undeclared policy on the application's managed table still fails",
    async () => {
      const { verify } = await initThenCheck({
        change: 'CREATE POLICY own_profile ON public.profile FOR SELECT USING (true)',
      });

      expect(verify['app']).toMatchObject({
        ok: false,
        failures: [expect.stringContaining('public/profile/own_profile')],
      });
    },
    timeout,
  );

  it(
    'a missing platform role fails verify and is not signed',
    async () => {
      expect(await initThenCheck({ change: 'ALTER ROLE anon RENAME TO anon_gone' })).toEqual({
        supabaseOperations: [],
        verify: {
          app: clean,
          supabase: { ok: false, failures: ['database/anon'], warnings: [] },
        },
        sign: { app: 'unchanged', supabase: 'failed' },
      });
    },
    timeout,
  );

  it(
    "a missing foreign key target fails through the application's contract",
    async () => {
      const result = await initThenCheck({ change: 'DROP TABLE auth.users CASCADE' });

      expect(result).toMatchObject({
        verify: {
          app: {
            ok: false,
            failures: ['database/public/profile/foreign-key:userId->auth.users(id)'],
          },
          supabase: { ok: true, failures: [] },
        },
        sign: { app: 'failed', supabase: 'unchanged' },
      });
      expect(result.verify['supabase']?.warnings).toContain('database/auth/users');
    },
    timeout,
  );
});
