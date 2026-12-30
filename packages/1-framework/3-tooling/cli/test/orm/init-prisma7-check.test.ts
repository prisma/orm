import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import type { MountedTree, PackageManagerId, PackageManagerRunner } from '@prisma/cli-engine';
import { createTestCli } from '@prisma/cli-engine/testing';
import { timeouts } from '@repo/test-utils';
import { basename, join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { version as TOOLCHAIN_VERSION } from '../../package.json' with { type: 'json' };
import type {
  ContractEntryInput,
  InitContribution,
} from '../../src/commands/init/init-contribution';
import { BIN_COMMANDS, BIN_GROUPS } from '../../src/orm/cli';
import { createInitCommand } from '../../src/orm/init';
import { type ImportFromProject, importFromProject } from '../../src/orm/project-modules';
import { RELEASE_VERSIONS } from '../../src/orm/release-versions';
import { initWarnings } from '../helpers/init-warnings';
import { declareAddedPackages, withoutFakeAdditions } from '../utils/fake-package-manager';
import { PG } from '../utils/listed-drivers';
import { noBuildScriptSetting } from '../utils/pnpm-build-script';
import { noRegistryLookup, noRegistryPeersLookup } from '../utils/registry-keywords';
import { createTestProjectDir, fixtureAppDir } from '../utils/test-project-dir';

const FIXTURE = join(fixtureAppDir, 'fixtures/prisma7-project');
// The config module the installed facade names. The fixture app installs the workspace
// build, which names its workspace package; the published build names @prisma/orm-postgres.
const TARGET_CONFIG = '@internal/postgres/config';
const VIEW_DIAGNOSTIC = {
  code: 'PSL.PRISMA7_VIEW_UNSUPPORTED',
  message: 'View "UserInfo" is not supported; Prisma 8 has no views.',
  sourceId: 'prisma/schema.prisma',
  span: { start: { offset: 477, line: 26, column: 1 }, end: { offset: 481, line: 26, column: 5 } },
};

const PNPM_WORKSPACE_LEAK =
  'ERR_PNPM_WORKSPACE_PKG_NOT_FOUND  In : "@prisma/orm-postgres@workspace:*" is in the dependencies but no package named "@prisma/orm-postgres" is present in the workspace';

let projectDir: string;
let installs: (readonly string[])[];
let script: { readonly exitCode: number; readonly stderr: string }[];
let loadTargetConfig: ImportFromProject;
let loadInit: ImportFromProject;

const runner: PackageManagerRunner = async (request) => {
  installs.push([...request.args]);
  const result = script.shift() ?? { exitCode: 0, stderr: '' };
  if (result.exitCode === 0) declareAddedPackages(request);
  return result;
};

beforeEach(() => {
  projectDir = createTestProjectDir('orm-init-prisma7-check');
  installs = [];
  script = [];
  loadTargetConfig = importFromProject;
  loadInit = importFromProject;
});

afterEach(() => {
  rmSync(projectDir, { recursive: true, force: true });
});

function harness(packageManager?: PackageManagerId) {
  const commands: MountedTree = {
    ...BIN_COMMANDS,
    'orm init': createInitCommand({
      emitScaffoldedContract: vi.fn().mockResolvedValue(undefined),
      importFromProject: (cwd, specifier) =>
        specifier.endsWith('/init') ? loadInit(cwd, specifier) : loadTargetConfig(cwd, specifier),
      lookUpRegistryKeywords: noRegistryLookup,
      locateBuildScriptSetting: noBuildScriptSetting,
      lookUpRegistryPeers: noRegistryPeersLookup,
      releaseVersions: RELEASE_VERSIONS,
    }),
  };
  return createTestCli({
    commands,
    groups: BIN_GROUPS,
    version: '8.0.0-rc.45',
    packageManagerRunner: runner,
    ...(packageManager === undefined ? {} : { packageManager }),
  });
}

function copyFixture(): void {
  cpSync(FIXTURE, projectDir, { recursive: true });
  renameSync(join(projectDir, 'package.json.fixture'), join(projectDir, 'package.json'));
  mkdirSync(join(projectDir, 'node_modules/prisma'), { recursive: true });
  writeFileSync(
    join(projectDir, 'node_modules/prisma/package.json'),
    JSON.stringify({ name: 'prisma', version: '7.4.1', exports: { './config': './config.js' } }),
  );
  writeFileSync(
    join(projectDir, 'node_modules/prisma/config.js'),
    'export const defineConfig = (c) => c;\n',
  );
}

function projectFile(relative: string): string {
  return readFileSync(join(projectDir, relative), 'utf-8');
}

function fixtureFile(relative: string): string {
  return readFileSync(join(FIXTURE, relative), 'utf-8');
}

/** The facade's real `defineConfig`, with `prisma7Schema` replaced or removed. */
async function targetConfigWith(
  prisma7Schema: ((schemaPath: string) => unknown) | undefined,
): Promise<ImportFromProject> {
  const real = await importFromProject(projectDir, TARGET_CONFIG);
  const defineConfig = real.kind === 'loaded' ? real.module['defineConfig'] : undefined;
  return async () => ({
    kind: 'loaded',
    module: { defineConfig, ...(prisma7Schema === undefined ? {} : { prisma7Schema }) },
  });
}

/** The facade's real init contribution, whose Prisma 7 contract entry builds `contractValue(schemaPath)`. */
function initWithContractValue(contractValue: (schemaPath: string) => unknown): ImportFromProject {
  return async (cwd, specifier) => {
    const real = await importFromProject(cwd, specifier);
    if (real.kind !== 'loaded') return real;
    const contribution = real.module['default'] as InitContribution;
    return {
      kind: 'loaded',
      module: {
        ...real.module,
        default: {
          ...contribution,
          contractEntry: (input: ContractEntryInput) => {
            const entry = contribution.contractEntry?.(input);
            return {
              renderTypeScript: () => entry?.renderTypeScript() ?? '',
              importRequirements: () => entry?.importRequirements() ?? [],
              contractValue: () => contractValue(input.path),
            };
          },
        },
      },
    };
  };
}

function refusingSource(schemaPath: string) {
  return {
    source: {
      format: 'psl',
      inputs: [schemaPath],
      load: async () => ({
        ok: false,
        failure: {
          summary: 'Prisma 7 schema interpretation failed',
          diagnostics: [VIEW_DIAGNOSTIC],
        },
      }),
    },
  };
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

function expectProjectUnchangedApartFromTheCheckInstall(): void {
  expect(projectFile('prisma.config.ts')).toBe(fixtureFile('prisma.config.ts'));
  expect(existsSync(join(projectDir, 'prisma7.config.ts'))).toBe(false);
  expect(withoutFakeAdditions(projectFile('package.json'))).toEqual(
    JSON.parse(fixtureFile('package.json.fixture')),
  );
  expect(existsSync(join(projectDir, 'src/prisma'))).toBe(false);
  expect(existsSync(join(projectDir, 'prisma-8.md'))).toBe(false);
  expect(installs).toEqual([['add', `@prisma/orm-postgres@${TOOLCHAIN_VERSION}`, 'dotenv', PG]]);
}

describe('the Prisma 7 check before init changes the project', () => {
  it(
    'refuses with the source diagnostics and leaves the project unchanged',
    async () => {
      copyFixture();
      loadInit = initWithContractValue(refusingSource);

      const run = await harness().run([...prisma7Argv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: {
          code: 'CLI.INIT_PRISMA7_SCHEMA_REFUSED',
          why: 'Prisma 7 schema interpretation failed\n  prisma/schema.prisma:26:1 PSL.PRISMA7_VIEW_UNSUPPORTED View "UserInfo" is not supported; Prisma 8 has no views.',
          nextActions: [
            expect.objectContaining({
              kind: 'edit-file',
              label:
                'Edit prisma/schema.prisma as each finding says (see the Prisma 7 contract source section of the @prisma/orm-postgres README)',
            }),
            expect.objectContaining({
              label:
                'Or run this command with the other flags you gave, but without `--from-prisma7-schema`',
              command: 'prisma-test orm init',
            }),
            expect.objectContaining({
              label: expect.stringMatching(
                /^init added @prisma\/orm-postgres, dotenv and pg to package\.json before checking; to undo that, remove them with `\w+ (remove|uninstall) @prisma\/orm-postgres dotenv pg`\.$/,
              ),
            }),
          ],
          meta: {
            schemaPath: 'prisma/schema.prisma',
            summary: 'Prisma 7 schema interpretation failed',
            diagnostics: [VIEW_DIAGNOSTIC],
            packagesAdded: ['@prisma/orm-postgres', 'dotenv', 'pg'],
          },
        },
      });
      expectProjectUnchangedApartFromTheCheckInstall();
    },
    timeouts.coldTransformImport,
  );

  it(
    'names only the packages the project did not declare before the check',
    async () => {
      copyFixture();
      const manifest = JSON.parse(projectFile('package.json'));
      manifest.dependencies = { ...manifest.dependencies, dotenv: '^17.0.0' };
      writeFileSync(join(projectDir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
      loadInit = initWithContractValue(refusingSource);

      const run = await harness().run([...prisma7Argv(), '--json'], { cwd: projectDir });

      expect(run.envelope).toMatchObject({
        error: {
          code: 'CLI.INIT_PRISMA7_SCHEMA_REFUSED',
          nextActions: [
            expect.anything(),
            expect.anything(),
            expect.objectContaining({
              label: expect.stringMatching(
                /^init added @prisma\/orm-postgres and pg to package\.json before checking; to undo that, remove them with `\w+ (remove|uninstall) @prisma\/orm-postgres pg`\.$/,
              ),
            }),
          ],
          meta: { packagesAdded: ['@prisma/orm-postgres', 'pg'] },
        },
      });
      expect(installs).toEqual([['add', `@prisma/orm-postgres@${TOOLCHAIN_VERSION}`, PG]]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'refuses --from-prisma7-schema when the facade has no Prisma 7 source',
    async () => {
      copyFixture();
      loadTargetConfig = await targetConfigWith(undefined);

      const run = await harness().run([...prisma7Argv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: {
          code: 'CLI.INIT_PRISMA7_SOURCE_UNAVAILABLE',
          why: '@prisma/orm-postgres does not provide a Prisma 7 contract source, so it cannot read prisma/schema.prisma.',
          meta: {
            schemaPath: 'prisma/schema.prisma',
            packageName: '@prisma/orm-postgres',
            packagesAdded: ['@prisma/orm-postgres', 'dotenv', 'pg'],
          },
        },
      });
      expectProjectUnchangedApartFromTheCheckInstall();
    },
    timeouts.coldTransformImport,
  );

  it(
    'runs a fresh init after a yes to the question when the facade has no Prisma 7 source',
    async () => {
      copyFixture();
      loadTargetConfig = await targetConfigWith(undefined);

      const run = await harness().run(['orm', 'init'], {
        cwd: projectDir,
        isTty: { stdin: true },
        answers: [true, 'psl', 'src/prisma/contract.prisma', basename(projectDir), false],
      });

      expect(run.exitCode).toBe(0);
      expect(run.presented?.data).toMatchObject({
        targetPackage: expect.objectContaining({ shortName: 'postgres' }),
        authoring: 'psl',
        schemaPath: 'src/prisma/contract.prisma',
      });
      expect(run.presented?.data).not.toHaveProperty('prisma7');
      expect(initWarnings(run).filter((text) => text.includes('cannot read'))).toEqual([
        '@prisma/orm-postgres cannot read Prisma 7 schemas, so init sets up a fresh Prisma 8 project instead and leaves prisma/schema.prisma alone. It asks before replacing the Prisma 7 prisma.config.ts, and it installs the Prisma 8 CLI, which replaces the Prisma 7 CLI.',
      ]);
      expect(projectFile('prisma.config.ts')).toContain('definePrismaConfig');
      expect(installs[0]).toEqual([
        'add',
        `@prisma/orm-postgres@${TOOLCHAIN_VERSION}`,
        'dotenv',
        PG,
      ]);
      expect(installs.filter((args) => args.includes('dotenv'))).toHaveLength(1);
    },
    timeouts.coldTransformImport,
  );

  it(
    'names the packages it installed when a later consent cannot be answered',
    async () => {
      copyFixture();

      const run = await harness().run(
        ['orm', 'init', '--from-prisma7-schema', 'prisma/schema.prisma', '--json'],
        { cwd: projectDir },
      );

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        error: {
          code: 'CLI.CONSENT_REQUIRED',
          nextActions: expect.arrayContaining([
            expect.objectContaining({
              label: expect.stringMatching(
                /^init added @prisma\/orm-postgres, dotenv and pg to package\.json before checking; to undo that, remove them with `\w+ (remove|uninstall) @prisma\/orm-postgres dotenv pg`\.$/,
              ),
            }),
          ]),
          meta: expect.objectContaining({
            packagesAdded: ['@prisma/orm-postgres', 'dotenv', 'pg'],
          }),
        },
      });
      expectProjectUnchangedApartFromTheCheckInstall();
    },
    timeouts.coldTransformImport,
  );

  it(
    'names the config module and the cause, and the packages it installed, when the config module throws while loading',
    async () => {
      copyFixture();
      loadTargetConfig = async () => ({ kind: 'unloadable', cause: new Error('module exploded') });

      const run = await harness().run([...prisma7Argv(), '--json'], { cwd: projectDir });

      expect(run.envelope).toMatchObject({
        error: {
          code: 'CLI.INIT_PRISMA7_SOURCE_UNAVAILABLE',
          summary: 'Could not load @internal/postgres/config',
          why: expect.stringContaining('module exploded'),
          meta: {
            reason: 'unloadable',
            module: '@internal/postgres/config',
            packagesAdded: ['@prisma/orm-postgres', 'dotenv', 'pg'],
          },
          nextActions: expect.arrayContaining([
            expect.objectContaining({
              label: expect.stringContaining(
                'init added @prisma/orm-postgres, dotenv and pg to package.json before checking; to undo that, remove them with',
              ),
            }),
          ]),
        },
      });
      expectProjectUnchangedApartFromTheCheckInstall();
    },
    timeouts.coldTransformImport,
  );

  it.each([
    [
      'the source throws',
      'CONTRACT.SOURCE_LOAD_FAILED',
      () =>
        initWithContractValue((schemaPath) => ({
          source: {
            format: 'psl',
            inputs: [schemaPath],
            load: async () => {
              throw new Error('source exploded');
            },
          },
        })),
    ],
  ])(
    'names the packages it installed when %s',
    async (_case, code, loader) => {
      copyFixture();
      loadInit = loader();

      const run = await harness().run([...prisma7Argv(), '--json'], { cwd: projectDir });

      expect(run.envelope).toMatchObject({
        error: {
          code,
          nextActions: expect.arrayContaining([
            expect.objectContaining({
              label: expect.stringMatching(
                /^init added @prisma\/orm-postgres, dotenv and pg to package\.json before checking; to undo that, remove them with/,
              ),
            }),
          ]),
          meta: expect.objectContaining({
            packagesAdded: ['@prisma/orm-postgres', 'dotenv', 'pg'],
          }),
        },
      });
      expectProjectUnchangedApartFromTheCheckInstall();
    },
    timeouts.coldTransformImport,
  );

  it(
    'runs a failed pnpm install once before the check and reports it, whatever pnpm said',
    async () => {
      copyFixture();
      script = [{ exitCode: 1, stderr: PNPM_WORKSPACE_LEAK }];

      const run = await harness('pnpm').run([...prisma7Argv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        error: { code: 'CLI.INIT_INSTALL_FAILED', meta: { filesWritten: [] } },
      });
      expect(installs).toEqual([
        ['add', `@prisma/orm-postgres@${TOOLCHAIN_VERSION}`, 'dotenv', PG],
      ]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'names the project package manager in the remove command',
    async () => {
      copyFixture();
      writeFileSync(join(projectDir, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n");
      loadInit = initWithContractValue(refusingSource);

      const run = await harness('pnpm').run([...prisma7Argv(), '--json'], { cwd: projectDir });

      expect(run.envelope).toMatchObject({
        error: {
          code: 'CLI.INIT_PRISMA7_SCHEMA_REFUSED',
          nextActions: expect.arrayContaining([
            expect.objectContaining({
              label: expect.stringContaining('`pnpm remove @prisma/orm-postgres dotenv pg`'),
            }),
          ]),
        },
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'says the facade could not be loaded when it was installed but does not resolve',
    async () => {
      copyFixture();
      loadTargetConfig = async () => ({ kind: 'not-installed' });

      const run = await harness().run([...prisma7Argv(), '--json'], { cwd: projectDir });

      expect(run.envelope).toMatchObject({
        error: {
          code: 'CLI.INIT_PRISMA7_SOURCE_UNAVAILABLE',
          summary: 'Could not load @internal/postgres/config from the project',
          meta: { reason: 'not-resolvable', module: '@internal/postgres/config' },
          nextActions: expect.arrayContaining([
            expect.objectContaining({
              label: expect.stringMatching(
                /^Check that @prisma\/orm-postgres is installed and exports @internal\/postgres\/config/,
              ),
            }),
          ]),
        },
      });
      expectProjectUnchangedApartFromTheCheckInstall();
    },
    timeouts.coldTransformImport,
  );

  it(
    'refuses --skip-install with nothing changed when the facade is not installed',
    async () => {
      copyFixture();
      loadInit = async () => ({ kind: 'not-installed' });

      const run = await harness().run([...prisma7Argv('--skip-install'), '--json'], {
        cwd: projectDir,
      });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: {
          code: 'CLI.INIT_TARGET_PACKAGE_NOT_INSTALLED',
          meta: { packageName: '@prisma/orm-postgres' },
        },
      });
      expect(installs).toEqual([]);
      expect(projectFile('prisma.config.ts')).toBe(fixtureFile('prisma.config.ts'));
      expect(projectFile('package.json')).toBe(fixtureFile('package.json.fixture'));
      expect(existsSync(join(projectDir, 'src/prisma'))).toBe(false);
    },
    timeouts.coldTransformImport,
  );

  it(
    'refuses a package whose config takes a Prisma 7 schema but whose contribution has no Prisma 7 quick reference',
    async () => {
      copyFixture();
      const real = await importFromProject(projectDir, '@prisma/orm-postgres/init');
      const contribution = real.kind === 'loaded' ? real.module['default'] : undefined;
      const { prisma7QuickReference: _dropped, ...withoutQuickReference } = Object(contribution);
      loadInit = async () => ({ kind: 'loaded', module: { default: withoutQuickReference } });

      const run = await harness().run([...prisma7Argv(), '--json'], { cwd: projectDir });

      expect(run.envelope).toMatchObject({
        ok: false,
        error: {
          code: 'CLI.INIT_CONTRIBUTION_UNAVAILABLE',
          why: expect.stringContaining(
            '@internal/postgres/config exports prisma7Schema, but the contribution has no prisma7QuickReference',
          ),
          meta: { packagesAdded: ['@prisma/orm-postgres', 'dotenv', 'pg'] },
        },
      });
      expectProjectUnchangedApartFromTheCheckInstall();
    },
    timeouts.coldTransformImport,
  );

  it(
    'reports a config module that exports prisma7Schema but no defineConfig as broken, not as having no Prisma 7 source',
    async () => {
      copyFixture();
      loadTargetConfig = async () => ({
        kind: 'loaded',
        module: { prisma7Schema: () => ({}) },
      });

      const run = await harness().run([...prisma7Argv(), '--json'], { cwd: projectDir });

      expect(run.envelope).toMatchObject({
        ok: false,
        error: {
          code: 'CLI.INIT_CONTRIBUTION_UNAVAILABLE',
          meta: { reason: 'invalid-shape' },
          why: expect.stringContaining(
            '@internal/postgres/config exports prisma7Schema, but not a defineConfig function',
          ),
        },
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'names the packages it installed when the check itself rejects',
    async () => {
      copyFixture();
      loadTargetConfig = async () => {
        throw new Error('could not read the config module manifest');
      };

      const run = await harness().run([...prisma7Argv(), '--json'], { cwd: projectDir });

      expect(run.envelope).toMatchObject({
        ok: false,
        error: {
          meta: expect.objectContaining({
            packagesAdded: ['@prisma/orm-postgres', 'dotenv', 'pg'],
          }),
          nextActions: expect.arrayContaining([
            expect.objectContaining({
              label: expect.stringMatching(/^init added @prisma\/orm-postgres, dotenv and pg/),
            }),
          ]),
        },
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'checks the installed facade under --skip-install without installing anything',
    async () => {
      copyFixture();

      const run = await harness().run(prisma7Argv('--skip-install'), { cwd: projectDir });

      expect(run.exitCode).toBe(0);
      expect(existsSync(join(projectDir, 'prisma7.config.ts'))).toBe(true);
      expect(installs).toEqual([]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'proceeds to the scaffold when the source reads the schema',
    async () => {
      copyFixture();
      const loaded: string[] = [];
      loadTargetConfig = (cwd, specifier) => {
        loaded.push(specifier);
        return importFromProject(cwd, specifier);
      };

      const run = await harness().run(prisma7Argv(), { cwd: projectDir });

      expect(loaded).toEqual([TARGET_CONFIG]);

      expect(run.exitCode).toBe(0);
      expect(existsSync(join(projectDir, 'prisma7.config.ts'))).toBe(true);
      expect(existsSync(join(projectDir, 'src/prisma/db.ts'))).toBe(true);
      expect(run.presented?.data).toMatchObject({
        packagesInstalled: {
          status: 'installed',
          deps: ['@prisma/orm-postgres', 'dotenv', 'pg'],
        },
      });
      expect(installs[0]).toEqual([
        'add',
        `@prisma/orm-postgres@${TOOLCHAIN_VERSION}`,
        'dotenv',
        PG,
      ]);
      expect(installs.filter((args) => args.includes('dotenv'))).toHaveLength(1);
    },
    timeouts.coldTransformImport,
  );
});
