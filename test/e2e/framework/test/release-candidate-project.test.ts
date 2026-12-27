/**
 * A project exactly as the last release candidate left it upgrades as the upgrade instructions say. The fixtures type-check against this release (the e2e package's typecheck covers them and this file), and each project type-checks once a copy of it has been upgraded: rewritten by the upgrade scripts, and given the list of capabilities it requires as the `postgres-requires-capability-list` instructions say, which a project of the release candidate's could leave out. Without the list, emit refuses its contract source with what to add. With the list, the source emits, and writes the capabilities it requires as `requiredCapabilities` with keys prefixed by who provides them. A client created from the emitted contract, on a database set up from that same contract, warns nothing and runs a query and `transaction()`. The `contract.json` the release candidate emitted is refused with advice to follow the upgrade instructions, and the format version and contract hash upgrade scripts, run in that order on a copy, rewrite it and a snapshot of it into files this release reads. The client is typed from the contract emitted again, not from the release candidate's `contract.d.ts`: the user emits it again. A database the release candidate signed is not covered: the contract emitted again has new hashes, so that database needs the contract hash upgrade step.
 *
 * Each copy first goes through the upgrade scripts of the releases since the fixtures' tag, listed in `UPGRADE_SCRIPTS` and found by name whether pending or published; a release whose upgrade changes what the fixtures import adds its script there. The scripts run first because this release removes import paths of the PostgreSQL facade that two fixtures name: `ready-source/prisma.config.ts` and `typescript/contract.ts` import paths such as `@prisma/orm-postgres/target/pack`, which the facade no longer forwards from the platform packages. Those two files are left out of the package's typecheck as committed; the test type-checks them in the rewritten copy instead, which proves the script upgrades a real release-candidate project. Every other fixture is type-checked as the release candidate wrote it.
 *
 * The fixtures under `fixtures/release-candidate/` are copied unchanged from the tag `v8.0.0-rc.25` with `git show v8.0.0-rc.25:<path>`, and must never be emitted again in place:
 *
 * - `prisma-schema/` is `examples/multi-extension-monorepo/packages/feature-flags/` (`prisma.config.ts`, `src/contract.prisma`, `src/contract.json`, `src/contract.d.ts`).
 * - `typescript/` is `test/e2e/framework/test/fixtures/` (`prisma.config.ts`, `contract.ts`, `generated/contract.json`, `generated/contract.d.ts`).
 * - `ready-source/` builds its contract source itself, as `examples/supabase/README.md` and the PostgreSQL facade's README at the tag taught: its `prisma.config.ts` is that README form, with the imports the facade's README names, and `src/contract.prisma` is the `feature-flags` one.
 *
 * Emit and the upgrade script run on a copy, so the committed files stay as the release candidate wrote them, and the test pins each file's SHA-256 so that a regenerated fixture fails it.
 */

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import arktypeJson from '@prisma/orm-extension-arktype-json/runtime';
import pgvector from '@prisma/orm-extension-pgvector/runtime';
import { postgres18, postgresDriver } from '@prisma/orm-postgres/config';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import { timeouts, withClient, withDevDatabase } from '@repo/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Contract as PrismaSchemaContract } from './fixtures/release-candidate/prisma-schema/src/contract.d';
import type { Contract as TypeScriptContract } from './fixtures/release-candidate/typescript/generated/contract.d';
import { runDbInit } from './utils';

/** A contract type the release candidate emitted, with the capabilities the contract emitted again requires: its `contract.d.ts` still names `capabilities`, which this release does not read. */
type EmittedAgain<TContract> = TContract & {
  readonly requiredCapabilities: typeof listedCapabilities;
};

const execFileAsync = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI_BIN = resolve(__dirname, '../../../../packages/1-framework/3-tooling/cli/dist/bin.mjs');
const FIXTURES = resolve(__dirname, 'fixtures/release-candidate');
const E2E_TSCONFIG = resolve(__dirname, '../tsconfig.json');
const TSC = createRequire(import.meta.url).resolve('typescript/bin/tsc');
const REPO_ROOT = resolve(__dirname, '../../../..');

/**
 * The application script of the upgrade fragment named `fragment`, found by its file name, while
 * pending or wherever release preparation has published it.
 */
function upgradeScript(fragment: string): string {
  const file = `${fragment}.ts`;
  const found = [
    join(REPO_ROOT, 'upgrade-instructions/pending', fragment, 'app'),
    join(REPO_ROOT, 'skills/prisma-8/upgrading/app'),
  ]
    .filter((dir) => existsSync(dir))
    .flatMap((dir) =>
      readdirSync(dir, { recursive: true, encoding: 'utf8' })
        .filter((path) => basename(path) === file)
        .map((path) => join(dir, path)),
    );
  if (found.length !== 1) {
    throw new Error(
      `expected one ${file} for the upgrade fragment ${fragment}, found ${found.length}`,
    );
  }
  return found[0] ?? '';
}

/** The application scripts of each release since the fixtures' tag, in order. Add a release's here when it changes what the fixtures import. */
const UPGRADE_SCRIPTS = ['facade-paths-an-application-uses'].map(upgradeScript);
const STORED_FILES_FORMAT_VERSION_SCRIPT = upgradeScript('stored-files-format-version');
const CONTRACT_HASH_INPUTS_SCRIPT = upgradeScript('contract-hash-inputs');
// Inside the fixtures package, so the copy resolves its packages and reads its manifest.
const SCRATCH_PARENT = resolve(__dirname, 'fixtures/.vitest');

const capabilitiesBlock = 'capabilities {\n  +postgres18\n  +postgresDriver\n}';

const blockMissing = `State the capabilities your contract requires in a capabilities block in your schema. The schema has none, and the config lists none. Add this to your schema:\n\n${capabilitiesBlock}`;

const builtSourceListMissing =
  "State the capabilities your contract requires in a capabilities block in your schema, or in requiredCapabilities in the options of prismaContract('./src/contract.prisma'). The schema has no block, and the options have no list.";

const listMissing =
  "State the capabilities your contract requires in requiredCapabilities in defineContract. The list is missing. Write this in defineContract, with its import:\n\nrequiredCapabilities: [...postgres18, ...postgresDriver]\n\nimport { postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';";

/** In `file` of `scratch`, `from`, which must occur exactly once, replaced by `to`. */
async function replaceOnce(scratch: string, file: string, from: string, to: string) {
  const path = join(scratch, file);
  const text = await readFile(path, 'utf-8');
  if (text.split(from).length !== 2) throw new Error(`expected ${file} to hold ${from} once`);
  await writeFile(path, text.replace(from, to));
}

async function addCapabilitiesBlock(scratch: string) {
  await replaceOnce(
    scratch,
    'src/contract.prisma',
    '// use prisma-8\n',
    `// use prisma-8\n\n${capabilitiesBlock}\n`,
  );
}

const projects = {
  prismaSchema: {
    dir: join(FIXTURES, 'prisma-schema'),
    contractJson: 'src/contract.json',
    refusal: blockMissing,
    listCapabilities: addCapabilitiesBlock,
  },
  typescript: {
    dir: join(FIXTURES, 'typescript'),
    contractJson: 'generated/contract.json',
    refusal: listMissing,
    listCapabilities: async (scratch: string) => {
      await replaceOnce(
        scratch,
        'contract.ts',
        "import { autoincrement, defineContract, now } from '@prisma/orm-postgres/contract-builder';",
        "import {\n  autoincrement,\n  defineContract,\n  now,\n  postgres18,\n  postgresDriver,\n} from '@prisma/orm-postgres/contract-builder';",
      );
      await replaceOnce(
        scratch,
        'contract.ts',
        '{ codecLookup: postgresCodecLookup,',
        '{ requiredCapabilities: [...postgres18, ...postgresDriver], codecLookup: postgresCodecLookup,',
      );
    },
  },
  readySource: {
    dir: join(FIXTURES, 'ready-source'),
    contractJson: 'src/contract.json',
    refusal: builtSourceListMissing,
    listCapabilities: async (scratch: string) => {
      await addCapabilitiesBlock(scratch);
      await replaceOnce(
        scratch,
        'prisma.config.ts',
        "import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';",
        "import { capabilityMixins, defineConfig as ormConfig } from '@prisma/orm-postgres/config';",
      );
      await replaceOnce(
        scratch,
        'prisma.config.ts',
        'createNamespace: postgresCreateNamespace,\n',
        'createNamespace: postgresCreateNamespace,\n      capabilityMixins,\n',
      );
    },
  },
} as const;

const fixtureHashes = {
  'prisma-schema/prisma.config.ts':
    'e21d5423d91379a1119d5ed350685e9aa96a848a4e14b83f7a8eaba1865e6bd2',
  'prisma-schema/src/contract.d.ts':
    'fa224237c65501c85eda39e0d6f3c2d99b5450c49780207b006f257504343f27',
  'prisma-schema/src/contract.json':
    'd8a3ac426dbff8fae3026097250d195ab6e6711a70f98a004e14ef33d14eaf85',
  'prisma-schema/src/contract.prisma':
    '3c9d00148e8ad4aec616b8dd757391155a7a2348c2351ad3c86e947870d9ad89',
  'ready-source/prisma.config.ts':
    '8d65802e94de5c7ce361bc1d978db527310fe5a7a1244b9ed05126f43560dbe4',
  'ready-source/src/contract.prisma':
    '3c9d00148e8ad4aec616b8dd757391155a7a2348c2351ad3c86e947870d9ad89',
  'typescript/contract.ts': '446f0459f69e7e9d036ec7c197366a86ef631a7b6662150e818d9e1f2ee09884',
  'typescript/generated/contract.d.ts':
    'ae568c77e8cb5974e0fadbcfd23a446396920056d5b5f5869b479c48aa0b4450',
  'typescript/generated/contract.json':
    '0e0ea3481159c4bbcf39542651d2b254ea4935f7f3c203c640e496a906d84add',
  'typescript/prisma.config.ts': 'c648ca42c27e9e298db037511c2e84b7603afb255be91b65d358709b7ab72b68',
};

const listedCapabilities = [...postgresDriver, ...postgres18];

/** The keys the released contract-hash-inputs script writes for these projects: their release candidate's `sql.` and `postgres.` keys, renamed. The script is frozen, so a key a later release adds to postgres18 is not among them. */
const keysTheUpgradeScriptWrites = [
  'db.checkConstraint',
  'db.defaultInInsert',
  'db.distinctOn',
  'db.forKeyShare',
  'db.forNoKeyUpdate',
  'db.forShare',
  'db.forUpdate',
  'db.insertOnConflictSkip',
  'db.insertOnConflictTarget',
  'db.insertOnConflictWithoutTarget',
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.lateral',
  'db.lockNowait',
  'db.lockOf',
  'db.lockSkipLocked',
  'db.outerReferencesInDerivedTables',
  'db.returning',
  'db.scalarList',
];

const scratchDirs: string[] = [];

afterEach(async () => {
  for (const dir of scratchDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf-8'));
}

type Project = (typeof projects)[keyof typeof projects];

/** A copy of `project` rewritten by the upgrade scripts, and, unless `listed` is false, given the list of capabilities it requires as the upgrade instructions say. */
async function upgradedCopyOf(project: Project, { listed = true } = {}): Promise<string> {
  await mkdir(SCRATCH_PARENT, { recursive: true });
  const scratch = await mkdtemp(join(SCRATCH_PARENT, 'release-candidate-'));
  scratchDirs.push(scratch);
  await cp(project.dir, scratch, { recursive: true });
  for (const script of UPGRADE_SCRIPTS) await execFileAsync('node', [script, scratch]);
  if (listed) await project.listCapabilities(scratch);
  return scratch;
}

async function emitIn(scratch: string): Promise<string> {
  const { stdout, stderr } = await execFileAsync(
    'node',
    [CLI_BIN, 'contract', 'emit', '--config', 'prisma.config.ts'],
    { cwd: scratch },
  );
  return `${stdout}\n${stderr}`;
}

async function typecheck(scratch: string): Promise<void> {
  await writeFile(
    join(scratch, 'tsconfig.json'),
    JSON.stringify({
      extends: E2E_TSCONFIG,
      compilerOptions: { noEmit: true },
      include: ['**/*.ts'],
    }),
  );
  await execFileAsync('node', [TSC, '-p', 'tsconfig.json'], { cwd: scratch });
}

async function emitCopyOf(project: Project) {
  const scratch = await upgradedCopyOf(project);
  const output = await emitIn(scratch);
  const contractJsonPath = join(scratch, project.contractJson);
  return {
    output,
    contract: await readJson(contractJsonPath),
    contractJsonPath,
  };
}

function spyLog() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe('a project as the last release candidate left it', {
  timeout: timeouts.spinUpPpgDev,
}, () => {
  it('keeps every fixture as the release candidate wrote it', async () => {
    const hashes = Object.fromEntries(
      await Promise.all(
        Object.keys(fixtureHashes).map(async (path) => [
          path,
          createHash('sha256')
            .update(await readFile(join(FIXTURES, path)))
            .digest('hex'),
        ]),
      ),
    );
    expect(hashes).toEqual(fixtureHashes);
  });

  it.each(Object.entries(projects))(
    '%s: type-checks once it has been upgraded',
    async (_, project) => {
      await expect(typecheck(await upgradedCopyOf(project))).resolves.toBeUndefined();
    },
  );

  it.each(Object.entries(projects))(
    '%s: emit refuses the source that lists no capabilities, with what to add',
    async (_, project) => {
      const scratch = await upgradedCopyOf(project, { listed: false });

      await expect(emitIn(scratch)).rejects.toThrow(project.refusal);
    },
  );

  it('readySource: emit refuses a block that includes a supplied mixin the source was not given, and says to pass capabilityMixins', async () => {
    const scratch = await upgradedCopyOf(projects.readySource, { listed: false });
    await addCapabilitiesBlock(scratch);

    await expect(emitIn(scratch)).rejects.toThrow(
      'pass it `capabilityMixins` from the `/config` of your database package',
    );
  });

  it.each(Object.entries(projects))(
    '%s: once the list is written, emit writes it, each key prefixed by its provider',
    async (_, project) => {
      const emitted = await emitCopyOf(project);

      expect(emitted.output).not.toContain('CONTRACT.');
      expect(emitted.contract).toHaveProperty('requiredCapabilities', listedCapabilities);
      expect(emitted.contract).not.toHaveProperty('capabilities');
      expect(listedCapabilities[0]).toBe('conn.interactiveTransactions');
    },
  );

  it.each(Object.entries(projects).filter(([name]) => name !== 'readySource'))(
    '%s: the contract.json the release candidate emitted is refused as written by a pre-release',
    async (_, project) => {
      const contractJson = await readJson(join(project.dir, project.contractJson));

      expect(() => contractFromJson(contractJson)).toThrowError(
        expect.objectContaining({
          code: 'CONTRACT.FORMAT_VERSION_MISSING',
          why: expect.stringMatching(/ A pre-release of Prisma 8 wrote this file\.$/),
          nextActions: [
            {
              kind: 'open-url',
              label:
                'Follow the upgrade guide of each release since the one that wrote the file; the 8.0.0-rc.25 to 8.0.0-rc.26 guide says what to do before and after its `stored-files-format-version` script, which adds the format version, and its `contract-hash-inputs` script, a step that a contract that 8.0.0-rc.25 or an earlier release wrote also needs',
              url: 'https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading',
            },
          ],
        }) as unknown as Error,
      );
    },
  );

  it.each(Object.entries(projects).filter(([name]) => name !== 'readySource'))(
    '%s: the format version and contract hash scripts rewrite the contract.json and a snapshot of it into files this release reads',
    async (_, project) => {
      const scratch = await upgradedCopyOf(project);
      const contractJsonPath = join(scratch, project.contractJson);
      const original = await readFile(contractJsonPath, 'utf-8');
      const storageHash = (JSON.parse(original) as { storage: { storageHash: string } }).storage
        .storageHash;
      const snapshotDir = join(scratch, 'migrations/snapshots', storageHash);
      await mkdir(snapshotDir, { recursive: true });
      await writeFile(join(snapshotDir, 'contract.json'), original);

      await execFileAsync('node', [STORED_FILES_FORMAT_VERSION_SCRIPT, scratch]);
      const { stdout } = await execFileAsync('node', [CONTRACT_HASH_INPUTS_SCRIPT, scratch]);

      const rewritten = await readJson(contractJsonPath);
      const snapshots = await Promise.all(
        (await readdir(join(scratch, 'migrations/snapshots'))).map((hash) =>
          readJson(join(scratch, 'migrations/snapshots', hash, 'contract.json')),
        ),
      );
      expect(stdout).toContain('capabilities became "requiredCapabilities"');
      expect(snapshots).toHaveLength(1);
      for (const contract of [rewritten, ...snapshots]) {
        expect(contract).not.toHaveProperty('capabilities');
        expect(contractFromJson(contract).requiredCapabilities).toEqual(keysTheUpgradeScriptWrites);
      }
    },
  );

  it('ready source: the contract it emits again creates a client with no warning, which runs a query and transaction()', async () => {
    const emitted = await emitCopyOf(projects.readySource);

    await withDevDatabase(async ({ connectionString }) => {
      await runDbInit({ connectionString, contractJsonPath: emitted.contractJsonPath });

      const log = spyLog();
      const db = postgres({
        contract: contractFromJson<EmittedAgain<PrismaSchemaContract>>(emitted.contract),
        url: connectionString,
        log,
      });
      try {
        await db.transaction(async (tx) => {
          await tx.orm.public.FeatureFlag.create({ key: 'inside', enabled: true });
        });

        expect(await db.orm.public.FeatureFlag.select('key', 'enabled').all()).toEqual([
          { key: 'inside', enabled: true },
        ]);
        expect(log.warn).not.toHaveBeenCalled();
      } finally {
        await db.close();
      }
    });
  });

  it('prisma schema: the contract it emits again creates a client with no warning, which runs a query and transaction()', async () => {
    const emitted = await emitCopyOf(projects.prismaSchema);

    await withDevDatabase(async ({ connectionString }) => {
      await runDbInit({ connectionString, contractJsonPath: emitted.contractJsonPath });

      const log = spyLog();
      const db = postgres({
        contract: contractFromJson<EmittedAgain<PrismaSchemaContract>>(emitted.contract),
        url: connectionString,
        log,
      });
      try {
        await db.orm.public.FeatureFlag.create({ key: 'outside', enabled: false });
        await db.transaction(async (tx) => {
          await tx.orm.public.FeatureFlag.create({ key: 'inside', enabled: true });
        });

        expect(
          await db.orm.public.FeatureFlag.select('key', 'enabled')
            .orderBy((flag) => flag.key.asc())
            .all(),
        ).toEqual([
          { key: 'inside', enabled: true },
          { key: 'outside', enabled: false },
        ]);
        expect(log.warn).not.toHaveBeenCalled();
      } finally {
        await db.close();
      }
    });
  });

  it('typescript: the contract it emits again creates a client with no warning, which runs a query and transaction()', async () => {
    const emitted = await emitCopyOf(projects.typescript);

    await withDevDatabase(async ({ connectionString }) => {
      // The release candidate's pgvector contract space created vector; this release leaves it to the application's contract, which this copy has not been upgraded to declare.
      await withClient(connectionString, (client) =>
        client.query('CREATE EXTENSION IF NOT EXISTS vector'),
      );
      await runDbInit({ connectionString, contractJsonPath: emitted.contractJsonPath });

      const log = spyLog();
      const db = postgres({
        contract: contractFromJson<EmittedAgain<TypeScriptContract>>(emitted.contract),
        url: connectionString,
        extensions: [pgvector, arktypeJson],
        log,
      });
      try {
        await db.orm.public.User.first();
        await db.transaction(async (tx) => {
          await tx.orm.public.User.create({ email: 'release-candidate@example.com' });
        });

        expect(
          await db.orm.public.User.select('email')
            .where({ email: 'release-candidate@example.com' })
            .all(),
        ).toEqual([{ email: 'release-candidate@example.com' }]);
        expect(log.warn).not.toHaveBeenCalled();
      } finally {
        await db.close();
      }
    });
  });
});
