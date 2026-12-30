import { cpSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { MountedTree, PackageManagerRunner } from '@prisma/cli-engine';
import { createTestCli } from '@prisma/cli-engine/testing';
import { timeouts } from '@repo/test-utils';
import { basename, dirname, join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BIN_COMMANDS, BIN_GROUPS } from '../../src/orm/cli';
import { createInitCommand } from '../../src/orm/init';
import { importFromProject } from '../../src/orm/project-modules';
import { RELEASE_VERSIONS } from '../../src/orm/release-versions';
import { initWarnings } from '../helpers/init-warnings';
import { resultMatchingOutputSchema } from '../helpers/output-schema';
import { PG } from '../utils/listed-drivers';
import { noBuildScriptSetting } from '../utils/pnpm-build-script';
import { noRegistryLookup, noRegistryPeersLookup } from '../utils/registry-keywords';
import { createTestProjectDir, fixtureAppDir } from '../utils/test-project-dir';

const FIXTURE = join(fixtureAppDir, 'fixtures/prisma7-project');
const emit = vi.fn();
const commands: MountedTree = {
  ...BIN_COMMANDS,
  'orm init': createInitCommand({
    emitScaffoldedContract: emit,
    importFromProject,
    lookUpRegistryKeywords: noRegistryLookup,
    locateBuildScriptSetting: noBuildScriptSetting,
    lookUpRegistryPeers: noRegistryPeersLookup,
    releaseVersions: RELEASE_VERSIONS,
  }),
};

let projectDir: string;
let installExitCodes: number[];

const runner: PackageManagerRunner = async () => ({
  exitCode: installExitCodes.shift() ?? 0,
  stderr: '',
});

beforeEach(() => {
  projectDir = createTestProjectDir('orm-init-prisma7-output');
  installExitCodes = [];
  emit.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  rmSync(projectDir, { recursive: true, force: true });
});

function harness() {
  return createTestCli({ commands, groups: BIN_GROUPS, packageManagerRunner: runner });
}

function writeProjectFile(relative: string, content: string): void {
  mkdirSync(join(projectDir, dirname(relative)), { recursive: true });
  writeFileSync(join(projectDir, relative), content, 'utf-8');
}

function copyFixture(): void {
  cpSync(FIXTURE, projectDir, { recursive: true });
  renameSync(join(projectDir, 'package.json.fixture'), join(projectDir, 'package.json'));
  writeProjectFile(
    'node_modules/prisma/package.json',
    JSON.stringify({ name: 'prisma', version: '7.4.1', exports: { './config': './config.js' } }),
  );
  writeProjectFile('node_modules/prisma/config.js', 'export const defineConfig = (c) => c;\n');
}

function prisma7Argv(...extra: string[]): string[] {
  return [
    'orm',
    'init',
    '--from-prisma7-schema',
    'prisma/schema.prisma',
    '--confirm',
    basename(projectDir),
    ...extra,
  ];
}

const DATABASE_ACTIONS_INIT_NEVER_RUNS =
  /\bdb (init|update|migrate)\b|init (connected|signed|verified)/;

describe('the Prisma 7 result document', () => {
  it(
    'describes the whole run',
    async () => {
      copyFixture();

      const run = await harness().run([...prisma7Argv('--skip-install'), '--json'], {
        cwd: projectDir,
      });

      expect(run.exitCode).toBe(0);
      expect(resultMatchingOutputSchema('orm init', run.envelope)).toEqual({
        targetPackage: { name: '@prisma/orm-postgres', shortName: 'postgres' },
        authoring: 'prisma7',
        schemaPath: 'prisma/schema.prisma',
        filesWritten: [
          'prisma.config.ts',
          'src/prisma/db.ts',
          'prisma-8.md',
          '.env.example',
          'tsconfig.json',
          '.gitignore',
          '.gitattributes',
          'package.json',
        ],
        filesDeleted: [],
        filesRenamed: [{ from: 'prisma.config.ts', to: 'prisma7.config.ts' }],
        packagesInstalled: { status: 'skipped', deps: [], devDeps: [], requiredPeers: [] },
        contractEmitted: false,
        prisma7: {
          schemaPath: 'prisma/schema.prisma',
          configRenamedTo: 'prisma7.config.ts',
          scriptsRewritten: ['generate', 'migrate', 'studio'],
          packagesMoved: ['@prisma/prisma7@7'],
        },
      });
      expect(initWarnings(run)).toEqual([
        expect.stringContaining('package.json declares no "type"'),
      ]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'reports the moved packages and a prisma7 generate step when the client moved and the install ran',
    async () => {
      copyFixture();
      writeProjectFile(
        'package.json',
        `${JSON.stringify({
          name: 'app',
          scripts: { migrate: 'prisma migrate dev' },
          dependencies: { '@prisma/client': '^6.0.0' },
          devDependencies: { prisma: '^7.4.0' },
        })}\n`,
      );

      const run = await harness().run(prisma7Argv(), { cwd: projectDir });

      expect(run.exitCode).toBe(0);
      expect(run.presented?.data).toMatchObject({
        packagesInstalled: {
          status: 'installed',
          deps: ['@prisma/orm-postgres', 'dotenv', PG, '@prisma/client@7'],
          devDeps: [expect.stringMatching(/^prisma@/), '@types/node', '@prisma/prisma7@7'],
        },
        contractEmitted: true,
        prisma7: {
          scriptsRewritten: ['migrate'],
          packagesMoved: ['@prisma/client@7', '@prisma/prisma7@7'],
        },
      });
      expect(run.presented?.presentation.next).toEqual([
        expect.objectContaining({
          kind: 'user-choice',
          label: expect.stringContaining('DATABASE_URL'),
        }),
        expect.objectContaining({ kind: 'run-command', command: 'prisma db sign' }),
        expect.objectContaining({
          kind: 'edit-file',
          label: expect.stringContaining('src/prisma/db.ts'),
        }),
        expect.objectContaining({
          kind: 'user-choice',
          label: expect.stringContaining('prisma7 migrate dev'),
        }),
        expect.objectContaining({ kind: 'run-command', command: 'prisma7 generate' }),
        expect.objectContaining({
          kind: 'user-choice',
          label: expect.stringContaining('prisma-8.md'),
        }),
        expect.objectContaining({ kind: 'run-command', command: 'prisma init' }),
      ]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'fails with the install error, and the emit as the next step, when the install after the check fails',
    async () => {
      copyFixture();
      installExitCodes = [0, 1];

      const run = await harness().run([...prisma7Argv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: {
          code: 'CLI.INIT_INSTALL_FAILED',
          nextActions: expect.arrayContaining([
            expect.objectContaining({ command: 'prisma contract emit' }),
          ]),
        },
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'names the config it renamed and the packages it installed when the emit fails',
    async () => {
      copyFixture();
      emit.mockRejectedValue(new Error('contract source is not readable'));

      const run = await harness().run([...prisma7Argv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: {
          code: 'CLI.INIT_EMIT_FAILED',
          meta: {
            filesRenamed: [{ from: 'prisma.config.ts', to: 'prisma7.config.ts' }],
            filesDeleted: [],
            packagesInstalled: {
              deps: expect.arrayContaining(['@prisma/orm-postgres']),
              devDeps: expect.arrayContaining(['@prisma/prisma7@7']),
            },
          },
        },
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'writes nothing when the install before the check fails',
    async () => {
      copyFixture();
      installExitCodes = [1];

      const run = await harness().run([...prisma7Argv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: {
          code: 'CLI.INIT_INSTALL_FAILED',
          meta: expect.objectContaining({ filesWritten: [] }),
        },
      });
      expect(existsSync(join(projectDir, 'prisma7.config.ts'))).toBe(false);
      expect(existsSync(join(projectDir, 'src/prisma'))).toBe(false);
    },
    timeouts.coldTransformImport,
  );

  it(
    'never claims init did anything to the database',
    async () => {
      copyFixture();

      const run = await harness().run(prisma7Argv('--skip-install'), { cwd: projectDir });

      for (const action of run.presented?.presentation.next ?? []) {
        expect(action.label).not.toMatch(DATABASE_ACTIONS_INIT_NEVER_RUNS);
      }
    },
    timeouts.coldTransformImport,
  );

  it(
    'shows the schema, the rename, and the moved packages in the human output',
    async () => {
      copyFixture();
      writeProjectFile(
        'package.json',
        `${JSON.stringify({ name: 'app', dependencies: { '@prisma/client': '^6.0.0' }, devDependencies: { prisma: '^7.4.0' } })}\n`,
      );

      const run = await harness().run(prisma7Argv(), { cwd: projectDir, isTty: { stdout: true } });
      const blocks = run.presented?.presentation.human ?? [];

      expect(blocks[0]).toMatchObject({
        kind: 'fields',
        rows: [
          { label: 'target', value: 'postgres' },
          { label: 'authoring', value: 'prisma7' },
          { label: 'schema', value: 'prisma/schema.prisma' },
        ],
      });
      const tree = blocks.find((block) => block.kind === 'tree');
      const roots = Reflect.get(Object(tree), 'roots') as readonly {
        label: string;
        children?: readonly { label: string }[];
      }[];
      expect(roots.map((root) => root.label)).toEqual(['written', 'renamed', 'installed']);
      expect(roots[1]?.children).toEqual([
        { label: 'prisma.config.ts → prisma7.config.ts', tone: 'identifier' },
      ]);
      expect(roots[2]?.children).toEqual(
        expect.arrayContaining([
          { label: '@prisma/client@7 (Prisma 7)', tone: 'identifier' },
          { label: '@prisma/prisma7@7 (dev, Prisma 7)', tone: 'identifier' },
        ]),
      );
    },
    timeouts.coldTransformImport,
  );
});
