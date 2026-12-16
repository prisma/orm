import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pgvector from '@internal/extension-pgvector/control';
import postgis from '@internal/extension-postgis/control';
import type { SqlControlExtensionDescriptor } from '@internal/family-sql/control';
import { timeouts, withClient, withDevDatabase } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import {
  evictEngineCli,
  runOnEngine,
  setupTestDirectoryFromFixtures,
  withTempDir,
} from './utils/cli-test-helpers';
import { planMigrationAndSelfEmit } from './utils/journey-test-helpers';

/**
 * Each extension pack's contract declares its extension, so `db sign` adopts a database that has the extension without running a migration, and a database on the pack's old head, whose signature records the old install invariant, moves to the new head with `db migrate`.
 *
 * PGlite ships `vector` but not `postgis`. For PostGIS the test records the extension in `pg_extension` directly, which is all that verification and the migration's checks read. That row proves nothing about a real install, such as PostGIS's `geometry` type, and PGlite cannot run its `CREATE EXTENSION`, so for it the upgrade migration is shown to attempt it and fail.
 */

const JOURNEY_TIMEOUT = timeouts.spinUpPpgDev + timeouts.typeScriptCompilation;

interface PackCase {
  readonly title: string;
  readonly descriptor: SqlControlExtensionDescriptor<'postgres'>;
  readonly importPath: string;
  readonly extension: string;
  readonly installedByPglite: boolean;
}

const packs: readonly PackCase[] = [
  {
    title: 'the pgvector pack',
    descriptor: pgvector,
    importPath: '@internal/extension-pgvector/control',
    extension: 'vector',
    installedByPglite: true,
  },
  {
    title: 'the postgis pack, with the extension only as a pg_extension row',
    descriptor: postgis,
    importPath: '@internal/extension-postgis/control',
    extension: 'postgis',
    installedByPglite: false,
  },
];

function contractSpaceOf(pack: PackCase) {
  const space = pack.descriptor.contractSpace;
  if (space === undefined) throw new Error(`${pack.descriptor.id} declares no contract space`);
  return space;
}

function oldHeadOf(pack: PackCase): { readonly hash: string; readonly invariant: string } {
  const install = contractSpaceOf(pack).migrations.find(
    (m) => m.metadata.from === null && m.metadata.providedInvariants.length > 0,
  );
  const invariant = install?.metadata.providedInvariants[0];
  if (install === undefined || invariant === undefined) {
    throw new Error(`${pack.descriptor.id} has no old install migration`);
  }
  return { hash: install.metadata.to, invariant };
}

async function prepareDatabase(connectionString: string, pack: PackCase): Promise<void> {
  await withClient(connectionString, async (client) => {
    await client.query(
      'CREATE TABLE "user" (id integer NOT NULL, email text NOT NULL, PRIMARY KEY (id))',
    );
    if (pack.installedByPglite) {
      await client.query(`CREATE EXTENSION ${pack.extension}`);
      return;
    }
    await client.query('SET allow_system_table_mods = on');
    await client.query(
      `INSERT INTO pg_catalog.pg_extension (oid, extname, extowner, extnamespace, extrelocatable, extversion)
       VALUES ((SELECT max(oid)::int + 100000 FROM pg_catalog.pg_extension)::oid, $1, 10, 'public'::regnamespace, false, '1.0')`,
      [pack.extension],
    );
  });
}

function upgradeMigrationOf(pack: PackCase): string {
  const oldHead = oldHeadOf(pack);
  const upgrade = contractSpaceOf(pack).migrations.find((m) => m.metadata.from === oldHead.hash);
  if (upgrade === undefined) throw new Error(`${pack.descriptor.id} has no upgrade migration`);
  return upgrade.dirName;
}

/** The migration from the head that declared the extension in `public` to the head that declares it in the unbound namespace, which the search path locates. */
function searchPathMigrationOf(pack: PackCase) {
  const publicHead = contractSpaceOf(pack).migrations.find(
    (m) => m.dirName === upgradeMigrationOf(pack),
  )?.metadata.to;
  const searchPath = contractSpaceOf(pack).migrations.find((m) => m.metadata.from === publicHead);
  if (publicHead === undefined || searchPath === undefined) {
    throw new Error(`${pack.descriptor.id} has no search-path migration`);
  }
  return { publicHead, dirName: searchPath.dirName, ops: searchPath.ops };
}

async function removeExtension(connectionString: string, pack: PackCase): Promise<void> {
  await withClient(connectionString, async (client) => {
    if (pack.installedByPglite) {
      await client.query(`DROP EXTENSION ${pack.extension}`);
      return;
    }
    await client.query('SET allow_system_table_mods = on');
    await client.query('DELETE FROM pg_catalog.pg_extension WHERE extname = $1', [pack.extension]);
  });
}

async function installedExtensions(connectionString: string): Promise<readonly string[]> {
  return withClient(connectionString, async (client) => {
    const result = await client.query('SELECT extname FROM pg_catalog.pg_extension');
    return result.rows.map((row) => row.extname);
  });
}

async function appliedMigrations(connectionString: string, spaceId: string): Promise<string[]> {
  return withClient(connectionString, async (client) => {
    const result = await client.query(
      'SELECT migration_name FROM prisma.ledger WHERE space = $1 ORDER BY id',
      [spaceId],
    );
    return result.rows.map((row) => row.migration_name);
  });
}

async function storedContracts(connectionString: string): Promise<string[]> {
  return withClient(connectionString, async (client) => {
    const result = await client.query('SELECT core_hash FROM prisma.contract ORDER BY core_hash');
    return result.rows.map((row) => row.core_hash);
  });
}

function storeEveryContract(project: { readonly configPath: string }): void {
  const config = readFileSync(project.configPath, 'utf8');
  const stored = config.replace(/(connection: '[^']*',)/, '$1\n      ledgerContracts: true,');
  expect(stored).not.toBe(config);
  writeFileSync(project.configPath, stored);
}

async function signatures(
  connectionString: string,
): Promise<Record<string, { readonly hash: string; readonly invariants: readonly string[] }>> {
  return withClient(connectionString, async (client) => {
    const result = await client.query(
      "SELECT space, core_hash, invariants FROM prisma.signatures WHERE space <> '_prisma' ORDER BY space",
    );
    return Object.fromEntries(
      result.rows.map((row) => [row.space, { hash: row.core_hash, invariants: row.invariants }]),
    );
  });
}

withTempDir(({ createTempDir }) => {
  describe.each(packs)('$title', (pack) => {
    const spaceId = pack.descriptor.id;
    const headHash = contractSpaceOf(pack).headRef.hash;

    async function setUpProject(connectionString: string) {
      const project = setupTestDirectoryFromFixtures(
        createTempDir,
        'extension-packs',
        'prisma.config.with-db.ts',
        { '{{DB_URL}}': connectionString, '@internal/extension-pgvector/control': pack.importPath },
      );
      const emit = await runOnEngine(project, ['contract', 'emit']);
      expect(emit.exitCode, `contract emit: ${emit.stderr}`).toBe(0);
      await prepareDatabase(connectionString, pack);
      return project;
    }

    it(
      'signs a database that lists the extension and has no signature, which then verifies strictly',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const project = await setUpProject(connectionString);

          const sign = await runOnEngine(project, ['db', 'sign']);
          expect(sign.exitCode, `db sign: ${sign.stderr}`).toBe(0);
          expect((await signatures(connectionString))[spaceId]).toEqual({
            hash: headHash,
            invariants: [],
          });

          const verify = await runOnEngine(project, ['db', 'verify', '--strict']);
          expect(verify.exitCode, `db verify --strict: ${verify.stderr}`).toBe(0);
        });
      },
      JOURNEY_TIMEOUT,
    );

    async function setUpOnOldHead(connectionString: string) {
      const project = await setUpProject(connectionString);
      const plan = await planMigrationAndSelfEmit(project, ['--name', 'init']);
      expect(plan.exitCode, `migration plan: ${plan.stderr}`).toBe(0);
      const sign = await runOnEngine(project, ['db', 'sign']);
      expect(sign.exitCode, `db sign: ${sign.stderr}`).toBe(0);
      const oldHead = oldHeadOf(pack);
      await withClient(connectionString, (client) =>
        client.query(
          'UPDATE prisma.signatures SET core_hash = $1, invariants = $2::text[] WHERE space = $3',
          [oldHead.hash, [oldHead.invariant], spaceId],
        ),
      );
      return project;
    }

    it(
      'moves a database on the old head that has the extension to the new head with db migrate, storing the contract of each migration it applies',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const project = await setUpOnOldHead(connectionString);
          storeEveryContract(project);

          const migrate = await runOnEngine(project, ['db', 'migrate']);
          expect(migrate.exitCode, `db migrate: ${migrate.stderr}`).toBe(0);
          expect((await signatures(connectionString))[spaceId]).toEqual({
            hash: headHash,
            invariants: [oldHeadOf(pack).invariant],
          });
          expect(await appliedMigrations(connectionString, spaceId)).toEqual([
            upgradeMigrationOf(pack),
            searchPathMigrationOf(pack).dirName,
          ]);
          expect(await storedContracts(connectionString)).toEqual(
            [searchPathMigrationOf(pack).publicHead, headHash].sort(),
          );

          const verify = await runOnEngine(project, ['db', 'verify', '--strict']);
          expect(verify.exitCode, `db verify --strict: ${verify.stderr}`).toBe(0);
        });
      },
      JOURNEY_TIMEOUT,
    );

    it(
      'moves a database whose signature declares the extension in public to the new head with a migration that has no operations',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const project = await setUpOnOldHead(connectionString);
          const { publicHead, dirName, ops } = searchPathMigrationOf(pack);
          await withClient(connectionString, (client) =>
            client.query('UPDATE prisma.signatures SET core_hash = $1 WHERE space = $2', [
              publicHead,
              spaceId,
            ]),
          );

          const migrate = await runOnEngine(project, ['db', 'migrate']);
          expect(migrate.exitCode, `db migrate: ${migrate.stderr}`).toBe(0);
          expect(ops).toEqual([]);
          expect(await appliedMigrations(connectionString, spaceId)).toEqual([dirName]);
          expect((await signatures(connectionString))[spaceId]?.hash).toBe(headHash);

          const verify = await runOnEngine(project, ['db', 'verify', '--strict']);
          expect(verify.exitCode, `db verify --strict: ${verify.stderr}`).toBe(0);
        });
      },
      JOURNEY_TIMEOUT,
    );

    if (pack.installedByPglite) {
      it(
        'creates the extension when db migrate moves a database on the old head that lacks it',
        async () => {
          await withDevDatabase(async ({ connectionString }) => {
            const project = await setUpOnOldHead(connectionString);
            await removeExtension(connectionString, pack);

            const migrate = await runOnEngine(project, ['db', 'migrate']);
            expect(migrate.exitCode, `db migrate: ${migrate.stderr}`).toBe(0);
            expect(await installedExtensions(connectionString)).toContain(pack.extension);
            expect((await signatures(connectionString))[spaceId]).toEqual({
              hash: headHash,
              invariants: [oldHeadOf(pack).invariant],
            });
            expect(await appliedMigrations(connectionString, spaceId)).toEqual([
              upgradeMigrationOf(pack),
              searchPathMigrationOf(pack).dirName,
            ]);

            const verify = await runOnEngine(project, ['db', 'verify', '--strict']);
            expect(verify.exitCode, `db verify --strict: ${verify.stderr}`).toBe(0);
          });
        },
        JOURNEY_TIMEOUT,
      );
    } else {
      it(
        'runs CREATE EXTENSION when db migrate moves a database on the old head that lacks it, which PGlite cannot install',
        async () => {
          await withDevDatabase(async ({ connectionString }) => {
            const project = await setUpOnOldHead(connectionString);
            await removeExtension(connectionString, pack);

            const migrate = await runOnEngine(project, ['db', 'migrate']);
            expect(migrate.exitCode).not.toBe(0);
            expect(`${migrate.stdout}${migrate.stderr}`).toContain(
              `extension "${pack.extension}" is not available`,
            );
            expect((await signatures(connectionString))[spaceId]?.hash).toBe(oldHeadOf(pack).hash);
          });
        },
        JOURNEY_TIMEOUT,
      );
    }
  });
  describe('an application beside the pgvector pack that declares vector itself', () => {
    const PLANNER_REFUSAL = (namespace: string) =>
      `Database extension "vector" is declared in namespace "${namespace}" by this contract, and an extension declares it in namespace "unbound".`;
    const PLANNER_FIX =
      'Remove this declaration from the contract source; then run `prisma contract emit`; then run the command again. The extension that declares database extension "vector" installs it.';

    function declareVector(project: { readonly contractPath: string }, declaration: string) {
      const fixture = readFileSync(project.contractPath, 'utf8');
      const opening = 'export const contract = defineContract({';
      if (!fixture.includes(opening)) {
        throw new Error(`the fixture contract no longer contains "${opening}"`);
      }
      writeFileSync(
        project.contractPath,
        `import { extension, unbound } from '@internal/postgres/contract-builder';\n${fixture.replace(
          opening,
          `${opening}\n  ${declaration}`,
        )}`,
      );
    }

    function composePgvector(
      project: { readonly testDir: string; readonly configPath: string },
      composed: boolean,
    ) {
      const config = readFileSync(project.configPath, 'utf8');
      writeFileSync(
        project.configPath,
        composed
          ? config.replace('extensions: [],', 'extensions: [pack],')
          : config.replace('extensions: [pack],', 'extensions: [],'),
      );
      evictEngineCli(project.testDir);
    }

    function setUp(connectionString: string) {
      return setupTestDirectoryFromFixtures(
        createTempDir,
        'extension-packs',
        'prisma.config.with-db.ts',
        { '{{DB_URL}}': connectionString },
      );
    }

    it.each([
      [
        'a named namespace',
        "namespaces: ['extensions'],\n  entities: [extension('vector', { namespace: 'extensions' })],",
        'extensions',
      ],
      ['the default namespace', "entities: [extension('vector')],", 'public'],
    ])(
      'refuses to plan when it declares vector in %s',
      async (_, declaration, namespace) => {
        await withDevDatabase(async ({ connectionString }) => {
          const project = setUp(connectionString);
          declareVector(project, declaration);
          const emit = await runOnEngine(project, ['contract', 'emit']);
          expect(emit.exitCode, `contract emit: ${emit.stderr}`).toBe(0);

          const plan = await runOnEngine(project, ['migration', 'plan', '--name', 'init']);
          expect(plan.exitCode).not.toBe(0);
          expect(`${plan.stdout}${plan.stderr}`).toContain(PLANNER_REFUSAL(namespace));
          expect(`${plan.stdout}${plan.stderr}`).toContain(PLANNER_FIX);
          expect(`${plan.stdout}${plan.stderr}`).not.toContain('db verify --schema-only');
        });
      },
      JOURNEY_TIMEOUT,
    );

    it(
      'is refused by the contract-space check when it declares vector in the unbound namespace',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const project = setUp(connectionString);
          declareVector(project, "entities: [extension('vector', { namespace: unbound })],");
          const emit = await runOnEngine(project, ['contract', 'emit']);
          expect(emit.exitCode, `contract emit: ${emit.stderr}`).toBe(0);

          const plan = await runOnEngine(project, ['migration', 'plan', '--name', 'init']);
          expect(plan.exitCode).not.toBe(0);
          expect(`${plan.stdout}${plan.stderr}`).toContain('MIGRATION.CONTRACT_SPACE_VIOLATION');
        });
      },
      JOURNEY_TIMEOUT,
    );

    it(
      'plans no drop of vector when it stops declaring it once the pack is composed',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const project = setUp(connectionString);
          const fixtureContract = readFileSync(project.contractPath, 'utf8');
          composePgvector(project, false);
          declareVector(project, "entities: [extension('vector')],");
          expect((await runOnEngine(project, ['contract', 'emit'])).exitCode).toBe(0);
          const declared = await runOnEngine(project, ['migration', 'plan', '--name', 'declare']);
          expect(declared.exitCode, `migration plan: ${declared.stderr}`).toBe(0);

          const appDir = join(project.testDir, 'migrations', 'app');
          const declaration = readdirSync(appDir).find((dir) => dir.endsWith('_declare'));
          const declaredHash: string = JSON.parse(
            readFileSync(join(appDir, declaration ?? '', 'migration.json'), 'utf8'),
          ).to;

          writeFileSync(project.contractPath, fixtureContract);
          composePgvector(project, true);
          expect((await runOnEngine(project, ['contract', 'emit'])).exitCode).toBe(0);
          const removed = await runOnEngine(project, [
            'migration',
            'plan',
            '--from',
            declaredHash,
            '--name',
            'remove',
          ]);
          expect(removed.exitCode, `migration plan: ${removed.stderr}`).toBe(0);

          const removal = readdirSync(appDir).find((dir) => dir.endsWith('_remove'));
          expect(removal).toBeDefined();
          const ops: readonly { readonly id: string }[] = JSON.parse(
            readFileSync(join(appDir, removal ?? '', 'ops.json'), 'utf8'),
          );
          expect(ops.map((op) => op.id)).not.toContain('dropExtension.vector');
        });
      },
      JOURNEY_TIMEOUT,
    );
  });
});
