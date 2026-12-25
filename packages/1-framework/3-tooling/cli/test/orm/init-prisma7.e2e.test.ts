import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { MountedTree, PackageManagerRunner } from '@prisma/cli-engine';
import { createTestCli } from '@prisma/cli-engine/testing';
import { timeouts, withClient, withDevDatabase } from '@repo/test-utils';
import { basename, dirname, join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { version as TOOLCHAIN_VERSION } from '../../package.json' with { type: 'json' };
import { BIN_COMMANDS, BIN_GROUPS } from '../../src/orm/cli';
import { createInitCommand } from '../../src/orm/init';
import { emitScaffoldedContract } from '../../src/orm/init-emit';
import { importFromProject } from '../../src/orm/project-modules';
import { RELEASE_VERSIONS } from '../../src/orm/release-versions';
import { initWarningDiagnostics, initWarnings } from '../helpers/init-warnings';
import { declareAddedPackages, withoutFakeAdditions } from '../utils/fake-package-manager';
import { PG } from '../utils/listed-drivers';
import { noBuildScriptSetting } from '../utils/pnpm-build-script';
import { noRegistryLookup, noRegistryPeersLookup } from '../utils/registry-keywords';
import { createTestProjectDir, fixtureAppDir } from '../utils/test-project-dir';

const FIXTURE = join(fixtureAppDir, 'fixtures/prisma7-project');
/** `prisma7-project` with a view that has an `@id`, which Prisma 7 refuses too. */
const REFUSED_VIEW_FIXTURE = join(fixtureAppDir, 'fixtures/prisma7-project-refused-view');
const CLI_PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), '../..');
const CLI_BIN = join(CLI_PACKAGE_DIR, 'dist/bin.mjs');
const PRISMA_CONFIG = join(CLI_PACKAGE_DIR, '../../../../test/prisma-bin/config.mjs');

/** Puts a `prisma` in `dir` whose bin is this workspace's built CLI, as installing Prisma 8 would. */
function installPrisma8StandIn(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const manifest = {
    name: 'prisma',
    version: '8.0.0-rc.45',
    type: 'module',
    bin: { prisma: './bin.mjs' },
    exports: { './config': './config.mjs' },
  };
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest), 'utf-8');
  writeFileSync(join(dir, 'bin.mjs'), `await import('${pathToFileURL(CLI_BIN).href}');\n`, 'utf-8');
  writeFileSync(
    join(dir, 'config.mjs'),
    `export * from '${pathToFileURL(PRISMA_CONFIG).href}';\n`,
    'utf-8',
  );
}

/**
 * The real emit, spawning the project's `prisma` bin, which the package-manager runner puts there.
 * It installs nothing else, so the run reaches the emit with the project as the fixture left it.
 */
const commands: MountedTree = {
  ...BIN_COMMANDS,
  'orm init': createInitCommand({
    emitScaffoldedContract,
    importFromProject,
    lookUpRegistryKeywords: noRegistryLookup,
    locateBuildScriptSetting: noBuildScriptSetting,
    lookUpRegistryPeers: noRegistryPeersLookup,
    releaseVersions: RELEASE_VERSIONS,
  }),
};
let projectDir: string;
let installs: (readonly string[])[];

/** Adding `prisma@8.0.0-rc.45`, the `prisma` running init, replaces the project's Prisma 7 `prisma`. */
const runner: PackageManagerRunner = async (request) => {
  installs.push([...request.args]);
  declareAddedPackages(request);
  if (request.args.includes('prisma@8.0.0-rc.45')) {
    installPrisma8StandIn(join(request.cwd, 'node_modules/prisma'));
  }
  return { exitCode: 0, stderr: '' };
};

beforeEach(() => {
  projectDir = createTestProjectDir('orm-init-prisma7-e2e');
  installs = [];
});

afterEach(() => {
  rmSync(projectDir, { recursive: true, force: true });
});

function harness() {
  return createTestCli({
    commands,
    groups: BIN_GROUPS,
    version: '8.0.0-rc.45',
    packageManagerRunner: runner,
  });
}

function writeProjectFile(relative: string, content: string): void {
  mkdirSync(join(projectDir, dirname(relative)), { recursive: true });
  writeFileSync(join(projectDir, relative), content, 'utf-8');
}

function readProjectFile(relative: string): string {
  return readFileSync(join(projectDir, relative), 'utf-8');
}

function copyFixture(fixture = FIXTURE): void {
  cpSync(fixture, projectDir, { recursive: true });
  renameSync(join(projectDir, 'package.json.fixture'), join(projectDir, 'package.json'));
  writeProjectFile(
    'node_modules/prisma/package.json',
    JSON.stringify({ name: 'prisma', version: '7.4.1', exports: { './config': './config.js' } }),
  );
  writeProjectFile('node_modules/prisma/config.js', 'export const defineConfig = (c) => c;\n');
}

interface ChildRun {
  readonly exitCode: number | null;
  readonly envelope: Record<string, unknown> | undefined;
}

/**
 * The next steps init prints are commands the user runs, so they run here the
 * same way: the built CLI as a child process, with `DATABASE_URL` in its
 * environment, settling with a JSON result envelope on stdout.
 */
function runCli(args: readonly string[], connectionString: string): Promise<ChildRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_BIN, ...args, '--json'], {
      cwd: projectDir,
      env: { ...process.env, DATABASE_URL: connectionString, NO_COLOR: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf-8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8');
    });
    child.on('error', reject);
    child.on('close', (exitCode) => {
      let envelope: unknown;
      try {
        envelope = JSON.parse(stdout);
      } catch {
        envelope = undefined;
      }
      if (envelope === undefined && exitCode !== 0) {
        reject(
          new Error(`\`prisma ${args.join(' ')}\` exited ${exitCode} without a result: ${stderr}`),
        );
        return;
      }
      resolve({
        exitCode,
        envelope:
          typeof envelope === 'object' && envelope !== null
            ? (envelope as Record<string, unknown>)
            : undefined,
      });
    });
  });
}

/** The scaffolded config reads DATABASE_URL from the environment; the harness runs in-process. */
async function withDatabaseUrl<T>(connectionString: string, run: () => Promise<T>): Promise<T> {
  const previous = process.env['DATABASE_URL'];
  process.env['DATABASE_URL'] = connectionString;
  try {
    return await run();
  } finally {
    if (previous === undefined) {
      delete process.env['DATABASE_URL'];
    } else {
      process.env['DATABASE_URL'] = previous;
    }
  }
}

describe('init on the Prisma 7 fixture, end to end', () => {
  it(
    "emits the real contract and db sign then succeeds with no finding beyond init's warnings",
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        copyFixture();
        await withClient(connectionString, (client) =>
          client.query(readProjectFile('prisma/migrations/0001_init/migration.sql')),
        );

        const init = await withDatabaseUrl(connectionString, () =>
          harness().run(
            [
              'orm',
              'init',
              '--from-prisma7-schema',
              'prisma/schema.prisma',
              '--confirm',
              basename(projectDir),
              '--json',
            ],
            { cwd: projectDir },
          ),
        );

        expect(init.envelope).toMatchObject({ ok: true });
        expect(
          init.envelope?.diagnostics.map(({ code, severity }) => ({ code, severity })),
        ).toEqual(initWarningDiagnostics(init).map(({ code }) => ({ code, severity: 'warn' })));
        expect(initWarnings(init)).toEqual(
          expect.arrayContaining([expect.stringContaining('package.json declares no "type"')]),
        );
        expect(init.exitCode).toBe(0);
        expect(init.presented?.data).toMatchObject({ contractEmitted: true });
        expect(existsSync(join(projectDir, 'src/prisma/contract.d.ts'))).toBe(true);
        const contract = JSON.parse(readProjectFile('src/prisma/contract.json'));
        expect(Object.keys(contract.domain.namespaces.public.models).sort()).toEqual([
          'Post',
          'User',
        ]);
        expect(readdirSync(join(projectDir, 'prisma')).sort()).toEqual([
          'migrations',
          'schema.prisma',
        ]);

        const sign = await runCli(['db', 'sign'], connectionString);

        expect(sign.envelope).toMatchObject({
          ok: true,
          diagnostics: [],
          result: {
            spaces: [{ spaceId: 'app', outcome: 'created' }],
            advancedRefs: [{ spaceId: 'app', name: 'db' }],
          },
        });
        expect(sign.exitCode).toBe(0);
        expect(existsSync(join(projectDir, 'migrations/app/refs/db.json'))).toBe(true);

        const verify = await runCli(['db', 'verify'], connectionString);

        expect(verify.envelope).toMatchObject({ ok: true, diagnostics: [] });
        expect(verify.exitCode).toBe(0);
      });
    },
    timeouts.spinUpPpgDev * 2,
  );

  it(
    'accepts a schema with a view and emits its contract',
    async () => {
      copyFixture();
      const schemaPath = join(projectDir, 'prisma/schema.prisma');
      writeFileSync(
        schemaPath,
        `${readProjectFile('prisma/schema.prisma')}\nview UserInfo {\n  id    Int    @unique\n  email String\n}\n`,
      );

      const init = await withDatabaseUrl('postgresql://localhost:5432/unused', () =>
        harness().run(
          [
            'orm',
            'init',
            '--from-prisma7-schema',
            'prisma/schema.prisma',
            '--confirm',
            basename(projectDir),
            '--json',
          ],
          { cwd: projectDir },
        ),
      );

      expect(init.exitCode).toBe(0);
      expect(init.presented?.data).toMatchObject({ contractEmitted: true });
      const contract = JSON.parse(readProjectFile('src/prisma/contract.json'));
      expect(Object.keys(contract.storage.namespaces.public.entries.view)).toEqual(['UserInfo']);
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'refuses a schema that the contract source refuses before changing the project',
    async () => {
      copyFixture(REFUSED_VIEW_FIXTURE);
      const fixtureFile = (relative: string) =>
        readFileSync(join(REFUSED_VIEW_FIXTURE, relative), 'utf-8');

      const init = await harness().run(
        [
          'orm',
          'init',
          '--from-prisma7-schema',
          'prisma/schema.prisma',
          '--confirm',
          basename(projectDir),
          '--json',
        ],
        { cwd: projectDir },
      );

      expect(init.exitCode).toBe(2);
      expect(init.envelope).toMatchObject({
        ok: false,
        error: {
          code: 'CLI.INIT_PRISMA7_SCHEMA_REFUSED',
          why: expect.stringContaining(
            'prisma/schema.prisma:27:16 PSL.PRISMA7_VIEW_UNSUPPORTED View "UserInfo" can\'t have @id.',
          ),
          meta: {
            diagnostics: [expect.objectContaining({ code: 'PSL.PRISMA7_VIEW_UNSUPPORTED' })],
            packagesAdded: ['@prisma/orm-postgres', 'dotenv', 'pg'],
          },
        },
      });
      expect(readProjectFile('prisma.config.ts')).toBe(fixtureFile('prisma.config.ts'));
      expect(withoutFakeAdditions(readProjectFile('package.json'))).toEqual(
        JSON.parse(fixtureFile('package.json.fixture')),
      );
      expect(existsSync(join(projectDir, 'prisma7.config.ts'))).toBe(false);
      expect(existsSync(join(projectDir, 'src/prisma'))).toBe(false);
      expect(installs).toEqual([
        ['add', `@prisma/orm-postgres@${TOOLCHAIN_VERSION}`, 'dotenv', PG],
      ]);
    },
    timeouts.coldTransformImport,
  );
});
