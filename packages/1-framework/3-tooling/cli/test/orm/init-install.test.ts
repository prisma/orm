import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { MountedTree, PackageManagerId, PackageManagerRunner } from '@prisma/cli-engine';
import { createTestCli } from '@prisma/cli-engine/testing';
import { timeouts } from '@repo/test-utils';
import { basename, join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BIN_COMMANDS, BIN_GROUPS } from '../../src/orm/cli';
import { createInitCommand } from '../../src/orm/init';
import { importFromProject } from '../../src/orm/project-modules';
import { initWarnings } from '../helpers/init-warnings';
import { noRegistryLookup, noRegistryPeersLookup } from '../utils/registry-keywords';
import { createTestProjectDir } from '../utils/test-project-dir';

const emit = vi.fn();

/** The production tree, with `init` rebuilt around the injected fake emit. */
const commands: MountedTree = {
  ...BIN_COMMANDS,
  'orm init': createInitCommand({
    emitScaffoldedContract: emit,
    importFromProject,
    lookUpRegistryKeywords: noRegistryLookup,
    lookUpRegistryPeers: noRegistryPeersLookup,
  }),
};
const groups = BIN_GROUPS;

interface RunnerCall {
  readonly file: string;
  readonly args: readonly string[];
  readonly cwd: string;
}

interface ScriptedResult {
  readonly exitCode: number;
  readonly stderr: string;
}

let projectDir: string;
let calls: RunnerCall[];
let script: ScriptedResult[];
let onRun: (args: readonly string[]) => ScriptedResult | undefined;

const PNPM_WORKSPACE_LEAK =
  'ERR_PNPM_WORKSPACE_PKG_NOT_FOUND  In : "@prisma/orm-postgres@workspace:*" is in the dependencies but no package named "@prisma/orm-postgres" is present in the workspace';

beforeEach(() => {
  projectDir = createTestProjectDir('orm-init-install');
  calls = [];
  script = [];
  onRun = () => undefined;
  emit.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  rmSync(projectDir, { recursive: true, force: true });
});

const runner: PackageManagerRunner = async (request) => {
  calls.push({ file: request.file, args: [...request.args], cwd: request.cwd });
  return onRun(request.args) ?? script.shift() ?? { exitCode: 0, stderr: '' };
};

function harness(packageManager?: PackageManagerId) {
  return createTestCli({
    commands,
    groups,
    packageManagerRunner: runner,
    ...(packageManager === undefined ? {} : { packageManager }),
  });
}

function scaffoldArgv(...extra: string[]): string[] {
  return ['orm', 'init', '--target', 'postgres', '--authoring', 'psl', ...extra];
}

function skillCalls(): readonly RunnerCall[] {
  return calls.filter((call) => call.args.includes('skills'));
}

describe('init installs', () => {
  function installedAt(name: string, version: string, extra: Record<string, unknown> = {}): void {
    const dir = join(projectDir, 'node_modules', ...name.split('/'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version, ...extra }), 'utf-8');
  }

  /** Installs `prisma`, and a facade naming the toolchain and the framework at `peerRange`. */
  function cliAndFacadeAt(facadeVersion: string, peerRange: string, cliVersion: string): void {
    installedAt('prisma', cliVersion, { dependencies: { '@prisma/cli-engine': '0.1.1' } });
    installedAt('@prisma/orm-postgres', facadeVersion, {
      peerDependencies: {
        '@prisma/orm-framework': peerRange,
        '@prisma/orm-toolchain': peerRange,
        pg: '^8.22.0',
      },
    });
    installedAt('@prisma/orm-framework', peerRange.replace(/^[~^]/, ''));
    installedAt('@prisma/orm-toolchain', peerRange.replace(/^[~^]/, ''));
  }

  const engineCall = () =>
    calls.find((call) => call.args.some((arg) => arg.startsWith('@prisma/cli-engine')));

  function readManifest(): Record<string, unknown> {
    const manifestPath = join(projectDir, 'package.json');
    return existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf-8')) : {};
  }

  function installedVersion(name: string): string {
    const manifestPath = join(projectDir, 'node_modules', ...name.split('/'), 'package.json');
    return existsSync(manifestPath)
      ? String(JSON.parse(readFileSync(manifestPath, 'utf-8')).version)
      : '1.0.0';
  }

  /**
   * Writes a line for each package an `add` names, as a package manager does: a caret on the
   * installed version for a bare name or a dist-tag, and `lineFor` of anything else.
   */
  function packageManagerWrites(lineFor: (asked: string) => string | undefined): void {
    onRun = (args) => {
      if (args[0] !== 'add') return undefined;
      const field = args.includes('-D') ? 'devDependencies' : 'dependencies';
      const manifest = readManifest();
      const lines: Record<string, unknown> = { ...(manifest[field] as Record<string, unknown>) };
      for (const arg of args.slice(1).filter((arg) => !arg.startsWith('-'))) {
        const at = arg.indexOf('@', 1);
        const name = at === -1 ? arg : arg.slice(0, at);
        const asked = at === -1 ? 'latest' : arg.slice(at + 1);
        const line = asked === 'latest' ? `^${installedVersion(name)}` : lineFor(asked);
        if (line === undefined) delete lines[name];
        else lines[name] = line;
      }
      writeFileSync(
        join(projectDir, 'package.json'),
        `${JSON.stringify({ ...manifest, [field]: lines })}\n`,
        'utf-8',
      );
      return undefined;
    };
  }

  /** pnpm writes the line it is given, except an exact version for a pre-release. */
  const pnpmLine = (asked: string) =>
    /-/.test(asked) && /^[~^]/.test(asked) ? asked.slice(1) : asked;

  function listsBefore(dependencies: Record<string, string>): void {
    writeFileSync(
      join(projectDir, 'package.json'),
      `${JSON.stringify({ name: 'app', dependencies })}\n`,
      'utf-8',
    );
  }

  const askedCli = (args: readonly string[]) =>
    args.find((arg) => arg.startsWith('prisma@'))?.slice('prisma@'.length);

  const cliCalls = () => calls.filter((call) => askedCli(call.args) !== undefined);

  function listed(field: string, name: string): string | undefined {
    const lines = readManifest()[field];
    return typeof lines === 'object' && lines !== null && name in lines
      ? String(Reflect.get(lines, name))
      : undefined;
  }

  const cliLine = () => listed('devDependencies', 'prisma');

  const cliWarnings = (run: Parameters<typeof initWarnings>[0]) =>
    initWarnings(run).filter(
      (warning) => warning.includes('prisma line') || warning.includes('lists prisma'),
    );

  it.each([
    ['at GA', '8.1.0', '~8.1.0', '8.1.2', '^8.1.0', '^8.1.2', 1],
    [
      'naming its peers at exact versions',
      '8.0.0-rc.28',
      '8.0.0-rc.28',
      '8.0.0-rc.37',
      '8.0.0-rc.28',
      '8.0.0-rc.37',
      2,
    ],
  ])(
    'in a new project, writes the toolchain, the framework and prisma with one kind of range, beside a database package %s',
    async (_case, facadeVersion, peerRange, cliVersion, pinned, line, cliInstalls) => {
      cliAndFacadeAt(facadeVersion, peerRange, cliVersion);
      packageManagerWrites(pnpmLine);

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect({
        exitCode: run.exitCode,
        toolchain: listed('dependencies', '@prisma/orm-toolchain'),
        framework: listed('dependencies', '@prisma/orm-framework'),
        line: cliLine(),
        cliInstalls: cliCalls().length,
        devDeps: run.presented?.data,
        warnings: cliWarnings(run),
        advice: JSON.stringify(run.presented?.presentation.next).includes('prisma@'),
      }).toMatchObject({
        exitCode: 0,
        toolchain: pinned,
        framework: pinned,
        line,
        cliInstalls,
        devDeps: { packagesInstalled: { devDeps: [`prisma@${line}`, '@types/node'] } },
        warnings: [],
        advice: false,
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'writes a tilde on prisma beside a toolchain and a framework listed with tildes',
    async () => {
      cliAndFacadeAt('8.1.0-ea.0', '~8.1.0', '8.1.2');
      packageManagerWrites(pnpmLine);

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect({
        exitCode: run.exitCode,
        cli: cliCalls().map((call) => call.args),
        line: cliLine(),
        warnings: cliWarnings(run),
      }).toEqual({
        exitCode: 0,
        cli: [
          ['add', '-D', 'prisma@latest', '@types/node'],
          ['add', '-D', 'prisma@~8.1.2'],
        ],
        line: '~8.1.2',
        warnings: [],
      });
    },
    timeouts.coldTransformImport,
  );

  describe('in an application that uses Prisma Composer', () => {
    const composerWarnings = (run: Parameters<typeof initWarnings>[0]) =>
      initWarnings(run).filter((warning) => warning.includes('Composer'));

    function composerProject(): void {
      listsBefore({
        '@prisma/composer-prisma-cloud': '0.43.0',
        '@prisma/orm-extension-pgvector': '^8.1.0',
      });
      cliAndFacadeAt('8.1.0', '~8.1.0', '8.1.2');
      installedAt('@prisma/orm-extension-pgvector', '8.1.0');
      installedAt('@prisma/composer-prisma-cloud', '0.43.0');
    }

    it(
      'writes every Prisma line exactly in one extra install, and reports the lines written',
      async () => {
        composerProject();
        packageManagerWrites(pnpmLine);

        const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

        expect({
          exitCode: run.exitCode,
          lines: [
            '@prisma/orm-postgres',
            '@prisma/orm-toolchain',
            '@prisma/orm-framework',
            '@prisma/orm-extension-pgvector',
          ].map((name) => listed('dependencies', name)),
          prisma: cliLine(),
          extraInstall: calls.slice(-2).map((call) => call.args),
          output: run.presented?.data,
          warnings: composerWarnings(run),
        }).toMatchObject({
          exitCode: 0,
          lines: ['8.1.0', '8.1.0', '8.1.0', '8.1.0'],
          prisma: '8.1.2',
          extraInstall: [
            [
              'add',
              '@prisma/orm-postgres@8.1.0',
              '@prisma/orm-framework@8.1.0',
              '@prisma/orm-toolchain@8.1.0',
              '@prisma/orm-extension-pgvector@8.1.0',
            ],
            ['add', '-D', 'prisma@8.1.2'],
          ],
          output: {
            packagesInstalled: {
              deps: expect.arrayContaining([
                '@prisma/orm-postgres@8.1.0',
                '@prisma/orm-toolchain@8.1.0',
                '@prisma/orm-extension-pgvector@8.1.0',
              ]),
              devDeps: ['prisma@8.1.2', '@types/node'],
              requiredPeers: expect.arrayContaining([
                expect.objectContaining({ name: '@prisma/orm-toolchain', version: '8.1.0' }),
                expect.objectContaining({ name: '@prisma/orm-framework', version: '8.1.0' }),
              ]),
            },
          },
          warnings: [],
        });
      },
      timeouts.coldTransformImport,
    );

    it(
      'warns once with every line to write when the package manager writes ranges',
      async () => {
        composerProject();
        packageManagerWrites((asked) => (/^[~^]/.test(asked) ? asked : `^${asked}`));

        const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

        expect({
          exitCode: run.exitCode,
          toolchain: listed('dependencies', '@prisma/orm-toolchain'),
          output: run.presented?.data,
          warnings: composerWarnings(run),
        }).toMatchObject({
          exitCode: 0,
          toolchain: '^8.1.0',
          output: {
            packagesInstalled: {
              devDeps: ['prisma@^8.1.2', '@types/node'],
              requiredPeers: expect.arrayContaining([
                expect.objectContaining({ name: '@prisma/orm-toolchain', version: '^8.1.0' }),
              ]),
            },
          },
          warnings: [
            expect.stringContaining(
              '"@prisma/orm-postgres": "8.1.0", "@prisma/orm-framework": "8.1.0", "@prisma/orm-toolchain": "8.1.0", "@prisma/orm-extension-pgvector": "8.1.0", "@prisma/composer-prisma-cloud": "0.43.0", "prisma": "8.1.2"',
            ),
          ],
        });
      },
      timeouts.coldTransformImport,
    );

    it(
      'fails at exit 2 when the extra install fails, naming every line to write',
      async () => {
        composerProject();
        packageManagerWrites(pnpmLine);
        const writeLines = onRun;
        onRun = (args) =>
          args.includes('@prisma/orm-postgres@8.1.0')
            ? { exitCode: 1, stderr: 'ENOTFOUND registry' }
            : writeLines(args);

        const run = await harness().run([...scaffoldArgv(), '--json'], { cwd: projectDir });

        expect({
          exitCode: run.exitCode,
          envelope: run.envelope,
          advice: JSON.stringify(run.envelope).includes(
            '\\"@prisma/composer-prisma-cloud\\": \\"0.43.0\\", \\"prisma\\": \\"8.1.2\\"',
          ),
        }).toMatchObject({
          exitCode: 2,
          envelope: { ok: false, error: { code: 'CLI.INIT_INSTALL_FAILED' } },
          advice: true,
        });
        expect(emit).not.toHaveBeenCalled();
      },
      timeouts.coldTransformImport,
    );

    it(
      'accepts a Composer range in prisma that the installed Composer satisfies',
      async () => {
        composerProject();
        installedAt('prisma', '8.1.2', {
          dependencies: {
            '@prisma/cli-engine': '0.1.1',
            '@prisma/composer-prisma-cloud': '^0.43.0',
          },
        });
        packageManagerWrites(pnpmLine);

        const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

        expect(composerWarnings(run)).toEqual([]);
      },
      timeouts.coldTransformImport,
    );

    it(
      'writes a Composer line listed with a range exactly, at its installed version',
      async () => {
        composerProject();
        const manifest = readManifest();
        writeFileSync(
          join(projectDir, 'package.json'),
          `${JSON.stringify({
            ...manifest,
            dependencies: {
              ...(manifest['dependencies'] as Record<string, string>),
              '@prisma/composer-prisma-cloud': '^0.43.0',
            },
          })}\n`,
          'utf-8',
        );
        packageManagerWrites(pnpmLine);

        const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

        expect({
          exitCode: run.exitCode,
          composer: listed('dependencies', '@prisma/composer-prisma-cloud'),
          output: run.presented?.data,
          warnings: composerWarnings(run),
        }).toMatchObject({
          exitCode: 0,
          composer: '0.43.0',
          output: {
            packagesInstalled: {
              deps: expect.arrayContaining(['@prisma/composer-prisma-cloud@0.43.0']),
            },
          },
          warnings: [],
        });
      },
      timeouts.coldTransformImport,
    );

    it(
      'pins a Composer package listed in devDependencies there, exactly',
      async () => {
        composerProject();
        const manifest = readManifest();
        writeFileSync(
          join(projectDir, 'package.json'),
          `${JSON.stringify({
            ...manifest,
            devDependencies: { '@prisma/composer-cli': '^0.43.0' },
          })}\n`,
          'utf-8',
        );
        installedAt('@prisma/composer-cli', '0.43.0');
        packageManagerWrites(pnpmLine);

        const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

        expect({
          exitCode: run.exitCode,
          dev: listed('devDependencies', '@prisma/composer-cli'),
          runtime: listed('dependencies', '@prisma/composer-cli'),
          devInstall: calls.at(-1)?.args,
        }).toEqual({
          exitCode: 0,
          dev: '0.43.0',
          runtime: undefined,
          devInstall: ['add', '-D', '@prisma/composer-cli@0.43.0', 'prisma@8.1.2'],
        });
      },
      timeouts.coldTransformImport,
    );

    it(
      'leaves a peer it left at another version out of the extra install',
      async () => {
        composerProject();
        const manifest = readManifest();
        writeFileSync(
          join(projectDir, 'package.json'),
          `${JSON.stringify({
            ...manifest,
            dependencies: {
              ...(manifest['dependencies'] as Record<string, string>),
              '@prisma/orm-framework': '8.0.4',
            },
          })}\n`,
          'utf-8',
        );
        packageManagerWrites(pnpmLine);

        const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

        expect({
          exitCode: run.exitCode,
          framework: listed('dependencies', '@prisma/orm-framework'),
          pinned: calls.some((call) => call.args.includes('@prisma/orm-framework@8.1.0')),
        }).toEqual({ exitCode: 0, framework: '8.0.4', pinned: false });
      },
      timeouts.coldTransformImport,
    );

    it(
      'warns about a listed Prisma package whose installed version it cannot read',
      async () => {
        composerProject();
        const manifest = readManifest();
        writeFileSync(
          join(projectDir, 'package.json'),
          `${JSON.stringify({
            ...manifest,
            dependencies: {
              ...(manifest['dependencies'] as Record<string, string>),
              '@prisma/orm-extension-unread': '^8.1.0',
            },
          })}\n`,
          'utf-8',
        );
        packageManagerWrites(pnpmLine);

        const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

        expect({
          line: listed('dependencies', '@prisma/orm-extension-unread'),
          warnings: composerWarnings(run),
        }).toEqual({
          line: '^8.1.0',
          warnings: [
            'init could not read the installed version of @prisma/orm-extension-unread, so it left its line in package.json as it is. This project uses Prisma Composer, so list @prisma/orm-extension-unread at an exact version: the one installed, or the one your Composer version names.',
          ],
        });
      },
      timeouts.coldTransformImport,
    );

    it(
      'warns when prisma asks for a Composer range the installed Composer does not satisfy',
      async () => {
        composerProject();
        installedAt('prisma', '8.1.2', {
          dependencies: {
            '@prisma/cli-engine': '0.1.1',
            '@prisma/composer-prisma-cloud': '^0.44.0',
          },
        });
        packageManagerWrites(pnpmLine);

        const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

        expect(composerWarnings(run)).toEqual([
          expect.stringContaining(
            'prisma 8.1.2 carries @prisma/composer-prisma-cloud ^0.44.0, but package.json lists @prisma/composer-prisma-cloud at 0.43.0',
          ),
        ]);
      },
      timeouts.coldTransformImport,
    );

    it(
      'warns when the installed prisma carries another Composer version than the project lists',
      async () => {
        composerProject();
        installedAt('prisma', '8.1.2', {
          dependencies: {
            '@prisma/cli-engine': '0.1.1',
            '@prisma/composer-prisma-cloud': '0.44.0',
          },
        });
        packageManagerWrites(pnpmLine);

        const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

        expect(composerWarnings(run)).toEqual([
          'prisma 8.1.2 carries @prisma/composer-prisma-cloud 0.44.0, but package.json lists @prisma/composer-prisma-cloud at 0.43.0. Update Composer and prisma together, so that prisma carries the Composer version the project lists.',
        ]);
      },
      timeouts.coldTransformImport,
    );
  });

  it(
    'writes a caret on prisma beside a kept facade whose toolchain and framework lines have carets',
    async () => {
      listsBefore({
        '@prisma/orm-postgres': '^8.1.0',
        '@prisma/orm-toolchain': '^8.1.0',
        '@prisma/orm-framework': '^8.1.0',
      });
      cliAndFacadeAt('8.1.0', '~8.1.0', '8.1.2');
      packageManagerWrites(pnpmLine);

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect({ exitCode: run.exitCode, line: cliLine(), warnings: cliWarnings(run) }).toEqual({
        exitCode: 0,
        line: '^8.1.2',
        warnings: [],
      });
    },
    timeouts.coldTransformImport,
  );

  it.each([
    [
      'a toolchain at a caret beside a framework at a tilde',
      '^8.1.0',
      '~8.1.0',
      '^8.1.0 and ~8.1.0',
    ],
    ['a toolchain on a catalog line', 'catalog:', '^8.1.0', 'catalog: and ^8.1.0'],
  ])(
    'leaves the prisma line as written and says what to write, for %s',
    async (_case, toolchain, framework, named) => {
      listsBefore({
        '@prisma/orm-postgres': '^8.1.0',
        '@prisma/orm-toolchain': toolchain,
        '@prisma/orm-framework': framework,
      });
      cliAndFacadeAt('8.1.0', '~8.1.0', '8.1.2');
      packageManagerWrites(pnpmLine);

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect({
        exitCode: run.exitCode,
        cliInstalls: cliCalls().length,
        line: cliLine(),
        warnings: cliWarnings(run),
      }).toEqual({
        exitCode: 0,
        cliInstalls: 1,
        line: '^8.1.2',
        warnings: [expect.stringContaining(`they are listed at ${named}`)],
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'accepts the exact line pnpm writes for a prisma at a pre-release, as for the other lines',
    async () => {
      cliAndFacadeAt('8.1.0-ea.0', '~8.1.0', '8.2.0-ea.3');
      packageManagerWrites(pnpmLine);

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect({
        exitCode: run.exitCode,
        cli: cliCalls().map((call) => call.args),
        line: cliLine(),
        devDeps: run.presented?.data,
        warnings: cliWarnings(run),
      }).toMatchObject({
        exitCode: 0,
        cli: [
          ['add', '-D', 'prisma@latest', '@types/node'],
          ['add', '-D', 'prisma@~8.2.0-ea.3'],
        ],
        line: '8.2.0-ea.3',
        devDeps: { packagesInstalled: { devDeps: ['prisma@8.2.0-ea.3', '@types/node'] } },
        warnings: [],
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'accepts the exact line pnpm writes for a prisma at a pre-release asked for with a caret',
    async () => {
      cliAndFacadeAt('8.1.0', '~8.1.0', '8.2.0-ea.3');
      packageManagerWrites(pnpmLine);
      const writeLines = onRun;
      onRun = (args) => {
        const result = writeLines(args);
        if (askedCli(args) === 'latest') {
          const manifest = readManifest();
          writeFileSync(
            join(projectDir, 'package.json'),
            `${JSON.stringify({ ...manifest, devDependencies: { prisma: '8.2.0-ea.3' } })}\n`,
            'utf-8',
          );
        }
        return result;
      };

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect({
        exitCode: run.exitCode,
        cli: cliCalls().map((call) => call.args),
        line: cliLine(),
        warnings: cliWarnings(run),
      }).toEqual({
        exitCode: 0,
        cli: [
          ['add', '-D', 'prisma@latest', '@types/node'],
          ['add', '-D', 'prisma@^8.2.0-ea.3'],
        ],
        line: '8.2.0-ea.3',
        warnings: [],
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'warns when a GA prisma asked for with a tilde is written exactly, as under save-exact',
    async () => {
      cliAndFacadeAt('8.1.0-ea.0', '~8.1.0', '8.1.2');
      packageManagerWrites((asked) => (asked === '~8.1.2' ? '8.1.2' : pnpmLine(asked)));

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect({ exitCode: run.exitCode, line: cliLine(), warnings: cliWarnings(run) }).toEqual({
        exitCode: 0,
        line: '8.1.2',
        warnings: [
          expect.stringContaining('package.json lists prisma at 8.1.2, but init asked for ~8.1.2'),
        ],
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'reports the prisma line npm writes with its save prefix on an exact version, and says what to write',
    async () => {
      const [wanted, written] = ['8.0.0-rc.37', '^8.0.0-rc.37'];
      cliAndFacadeAt('8.0.0-rc.28', '8.0.0-rc.28', wanted);
      packageManagerWrites((asked) => (asked === wanted ? written : pnpmLine(asked)));

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect({
        exitCode: run.exitCode,
        line: cliLine(),
        devDeps: run.presented?.data,
        warnings: cliWarnings(run),
      }).toMatchObject({
        exitCode: 0,
        line: written,
        devDeps: { packagesInstalled: { devDeps: [`prisma@${written}`, '@types/node'] } },
        warnings: [
          expect.stringContaining(
            `package.json lists prisma at ${written}, but init asked for ${wanted}`,
          ),
        ],
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'reports no prisma line when the package manager wrote none',
    async () => {
      cliAndFacadeAt('8.1.0-ea.0', '~8.1.0', '8.1.2');
      packageManagerWrites((asked) => pnpmLine(asked));
      const writeLines = onRun;
      onRun = (args) => {
        writeLines(args);
        const manifest = readManifest();
        const { prisma: _dropped, ...devDependencies } = {
          ...(manifest['devDependencies'] as Record<string, string>),
        };
        writeFileSync(
          join(projectDir, 'package.json'),
          `${JSON.stringify({ ...manifest, devDependencies })}\n`,
          'utf-8',
        );
        return undefined;
      };

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect({
        exitCode: run.exitCode,
        devDeps: run.presented?.data,
        warnings: cliWarnings(run),
      }).toMatchObject({
        exitCode: 0,
        devDeps: { packagesInstalled: { devDeps: ['@types/node'] } },
        warnings: [expect.stringContaining('package.json does not list prisma')],
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'fails at exit 2 when the install that writes the prisma line fails, leaving the line the first install wrote',
    async () => {
      cliAndFacadeAt('8.1.0-ea.0', '~8.1.0', '8.1.2');
      packageManagerWrites(pnpmLine);
      const writeLines = onRun;
      onRun = (args) =>
        askedCli(args) === '~8.1.2'
          ? { exitCode: 1, stderr: 'ENOTFOUND registry' }
          : writeLines(args);

      const run = await harness().run([...scaffoldArgv(), '--json'], { cwd: projectDir });

      expect({
        exitCode: run.exitCode,
        envelope: run.envelope,
        retry: JSON.stringify(run.envelope).includes('prisma@~8.1.2'),
        line: cliLine(),
      }).toMatchObject({
        exitCode: 2,
        envelope: { ok: false, error: { code: 'CLI.INIT_INSTALL_FAILED' } },
        retry: true,
        line: '^8.1.2',
      });
      expect(emit).not.toHaveBeenCalled();
    },
    timeouts.coldTransformImport,
  );

  it(
    'replaces a prisma line the project listed before init with the line it writes',
    async () => {
      writeFileSync(
        join(projectDir, 'package.json'),
        `${JSON.stringify({ name: 'app', devDependencies: { prisma: '8.0.4' } })}\n`,
        'utf-8',
      );
      cliAndFacadeAt('8.1.0-ea.0', '~8.1.0', '8.1.2');
      packageManagerWrites(pnpmLine);

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect({ exitCode: run.exitCode, line: cliLine() }).toEqual({ exitCode: 0, line: '~8.1.2' });
    },
    timeouts.coldTransformImport,
  );

  it(
    'installs no engine, since the installed prisma package brings the one it runs on',
    async () => {
      installedAt('prisma', '8.0.0-rc.4', { dependencies: { '@prisma/cli-engine': '0.1.1' } });

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect({ exitCode: run.exitCode, calls: calls.map((call) => call.args) }).toEqual({
        exitCode: 0,
        calls: [
          ['add', '@prisma/orm-postgres', 'dotenv', 'pg'],
          ['add', '-D', 'prisma@latest', '@types/node'],
        ],
      });
      expect(JSON.stringify(initWarnings(run))).not.toContain('cli-engine');
    },
    timeouts.coldTransformImport,
  );

  it(
    'keeps the engine line of a project that already lists it, and says the line can go',
    async () => {
      writeFileSync(
        join(projectDir, 'package.json'),
        `${JSON.stringify({ name: 'app', devDependencies: { '@prisma/cli-engine': '0.9.0' } })}\n`,
        'utf-8',
      );

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      const manifest: { readonly devDependencies?: Record<string, string> } = JSON.parse(
        readFileSync(join(projectDir, 'package.json'), 'utf-8'),
      );
      expect({
        exitCode: run.exitCode,
        engine: engineCall(),
        line: manifest.devDependencies?.['@prisma/cli-engine'],
      }).toEqual({ exitCode: 0, engine: undefined, line: '0.9.0' });
      expect(initWarnings(run)).toEqual(
        expect.arrayContaining([
          "package.json lists @prisma/cli-engine. The prisma package already brings it, at the version it runs on, so you can remove that line unless the project's own code imports @prisma/cli-engine.",
        ]),
      );
    },
    timeouts.coldTransformImport,
  );

  it(
    'adds the runtime and development dependencies through the capability, then emits',
    async () => {
      packageManagerWrites(pnpmLine);
      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect(run.exitCode).toBe(0);
      expect(calls).toEqual([
        {
          file: expect.any(String),
          args: ['add', '@prisma/orm-postgres', 'dotenv', 'pg'],
          cwd: projectDir,
        },
        {
          file: expect.any(String),
          args: ['add', '-D', 'prisma@latest', '@types/node'],
          cwd: projectDir,
        },
      ]);
      expect(emit).toHaveBeenCalledWith({ cwd: projectDir });
      expect(run.presented?.data).toMatchObject({
        packagesInstalled: {
          status: 'installed',
          deps: ['@prisma/orm-postgres', 'dotenv', 'pg'],
          devDeps: [`prisma@^${installedVersion('prisma')}`, '@types/node'],
        },
        contractEmitted: true,
      });
      expect(run.spawns).toEqual([]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'announces each package-manager run as a step',
    async () => {
      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect(run.events).toContainEqual(
        expect.objectContaining({
          kind: 'step-started',
          step: expect.stringContaining('add @prisma/orm-postgres dotenv'),
        }),
      );
    },
    timeouts.coldTransformImport,
  );

  it(
    'fails at exit 2 with the install failure as its error',
    async () => {
      script = [{ exitCode: 1, stderr: 'ENOTFOUND registry.npmjs.org' }];

      const run = await harness().run([...scaffoldArgv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        exitCode: 2,
        error: { code: 'CLI.INIT_INSTALL_FAILED', severity: 'error' },
      });
      expect(emit).not.toHaveBeenCalled();
      expect(skillCalls()).toEqual([]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'fails at exit 2, naming the files on disk, when an install after the scaffold fails',
    async () => {
      script = [
        { exitCode: 0, stderr: '' },
        { exitCode: 1, stderr: 'ENOTFOUND registry.npmjs.org' },
      ];

      const run = await harness().run([...scaffoldArgv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(2);
      expect(calls.map((call) => call.args)).toEqual([
        ['add', '@prisma/orm-postgres', 'dotenv', 'pg'],
        ['add', '-D', 'prisma@latest', '@types/node'],
      ]);
      expect(run.envelope).toMatchObject({
        error: {
          code: 'CLI.INIT_INSTALL_FAILED',
          meta: {
            filesWritten: expect.arrayContaining([
              'prisma.config.ts',
              'src/prisma/contract.prisma',
            ]),
            filesDeleted: [],
            filesRenamed: [],
          },
        },
      });
      expect(emit).not.toHaveBeenCalled();
    },
    timeouts.coldTransformImport,
  );

  it(
    'fails at exit 2, naming the files on disk, when the contract emit fails after a good install',
    async () => {
      emit.mockRejectedValue(new Error('contract source is not readable'));
      packageManagerWrites(pnpmLine);

      const run = await harness().run([...scaffoldArgv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        exitCode: 2,
        error: { code: 'CLI.INIT_EMIT_FAILED', severity: 'error' },
      });
      expect(run.envelope).toMatchObject({
        error: {
          meta: {
            filesWritten: expect.arrayContaining(['prisma.config.ts']),
            filesDeleted: [],
            filesRenamed: [],
            packagesInstalled: {
              deps: ['@prisma/orm-postgres', 'dotenv', 'pg'],
              devDeps: [`prisma@^${installedVersion('prisma')}`, '@types/node'],
            },
            cause: expect.stringContaining('contract source is not readable'),
          },
        },
      });
      expect(skillCalls()).toEqual([]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'runs no skills command — the family-level `prisma init` owns skills setup',
    async () => {
      const run = await harness().run([...scaffoldArgv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(0);
      expect(skillCalls()).toEqual([]);
      expect(calls).toHaveLength(2);
      expect(JSON.stringify(run.presented?.data)).not.toContain('skills sync');
    },
    timeouts.coldTransformImport,
  );

  it(
    'runs a failed pnpm install once and reports it, whatever pnpm said',
    async () => {
      script = [{ exitCode: 1, stderr: PNPM_WORKSPACE_LEAK }];

      const run = await harness('pnpm').run([...scaffoldArgv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        error: { code: 'CLI.INIT_INSTALL_FAILED' },
      });
      expect(calls.map((call) => `${call.file} ${call.args.join(' ')}`)).toEqual([
        'pnpm add @prisma/orm-postgres dotenv pg',
      ]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'installs the driver the Mongo package declares as a peer dependency',
    async () => {
      const run = await harness().run(
        ['orm', 'init', '--target', 'mongodb', '--authoring', 'psl'],
        { cwd: projectDir },
      );

      expect(run.exitCode).toBe(0);
      expect(calls[0]).toEqual({
        file: expect.any(String),
        args: ['add', '@prisma/orm-mongo', 'dotenv', 'mongodb'],
        cwd: projectDir,
      });
      expect(calls.filter((call) => call.args.includes('mongodb'))).toHaveLength(1);
      expect(run.presented?.data).toMatchObject({
        packagesInstalled: { deps: ['@prisma/orm-mongo', 'dotenv', 'mongodb'] },
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'installs the driver the Postgres package declares as a peer dependency',
    async () => {
      const run = await harness().run(
        ['orm', 'init', '--target', 'postgres', '--authoring', 'psl'],
        {
          cwd: projectDir,
        },
      );

      expect(run.exitCode).toBe(0);
      expect(calls[0]).toEqual({
        file: expect.any(String),
        args: ['add', '@prisma/orm-postgres', 'dotenv', 'pg'],
        cwd: projectDir,
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'leaves out of the first install what the project already declares, and installs it later',
    async () => {
      writeFileSync(
        join(projectDir, 'package.json'),
        `${JSON.stringify({
          name: 'app',
          devDependencies: { dotenv: '^16.0.0' },
          peerDependencies: { pg: '^8.20.0' },
        })}\n`,
        'utf-8',
      );

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect(run.exitCode).toBe(0);
      expect(calls.map((call) => call.args)).toEqual([
        ['add', '@prisma/orm-postgres'],
        ['add', 'dotenv', 'pg'],
        ['add', '-D', 'prisma@latest', '@types/node'],
      ]);
      expect(run.presented?.data).toMatchObject({
        packagesInstalled: { deps: ['@prisma/orm-postgres', 'dotenv', 'pg'] },
      });
    },
    timeouts.coldTransformImport,
  );

  describe('--skip-install', () => {
    it(
      'installs nothing and emits nothing',
      async () => {
        const run = await harness().run(scaffoldArgv('--skip-install'), {
          cwd: projectDir,
        });

        expect(run.exitCode).toBe(0);
        expect(calls).toEqual([]);
        expect(emit).not.toHaveBeenCalled();
        expect(run.presented?.data).toMatchObject({
          packagesInstalled: { status: 'skipped', deps: [], devDeps: [] },
          contractEmitted: false,
        });
        expect(run.presented?.presentation.next).toContainEqual(
          expect.objectContaining({ kind: 'run-command', command: 'prisma contract emit' }),
        );
      },
      timeouts.coldTransformImport,
    );

    it(
      'tells the user to install prisma and leaves the engine to it',
      async () => {
        const run = await harness().run(scaffoldArgv('--skip-install', '--json'), {
          cwd: projectDir,
        });

        const advice = JSON.stringify(run.presented?.presentation.next);
        expect({
          prisma: advice.includes('prisma@latest'),
          engine: advice.includes('cli-engine'),
        }).toEqual({ prisma: true, engine: false });
      },
      timeouts.coldTransformImport,
    );
  });

  describe('on the Prisma 7 path', () => {
    const PRISMA7_SCHEMA =
      'datasource db {\n  provider = "postgresql"\n}\nmodel User {\n  id String @id\n}\n';

    function writePrisma7Project(manifest: Record<string, unknown>): void {
      mkdirSync(join(projectDir, 'prisma'), { recursive: true });
      writeFileSync(join(projectDir, 'prisma/schema.prisma'), PRISMA7_SCHEMA, 'utf-8');
      writeFileSync(join(projectDir, 'package.json'), `${JSON.stringify(manifest)}\n`, 'utf-8');
    }

    function prisma7Argv(): string[] {
      return [
        'orm',
        'init',
        '--from-prisma7-schema',
        'prisma/schema.prisma',
        '--confirm',
        basename(projectDir),
      ];
    }

    it(
      'installs the facade for the check first, then @prisma/client@7, @prisma/prisma7, and prisma@latest',
      async () => {
        writePrisma7Project({
          name: 'app',
          devDependencies: { prisma: '^7.4.0' },
          dependencies: { '@prisma/client': '^6.0.0' },
        });

        const run = await harness().run(prisma7Argv(), { cwd: projectDir });

        expect(run.exitCode).toBe(0);
        expect(calls.map((call) => call.args)).toEqual([
          ['add', '@prisma/orm-postgres', 'dotenv', 'pg'],
          ['add', '@prisma/client@7'],
          ['add', '-D', 'prisma@latest', '@types/node', '@prisma/prisma7@7'],
        ]);
      },
      timeouts.coldTransformImport,
    );

    it(
      'leaves a declared dotenv out of the check install and installs it with the rest',
      async () => {
        writePrisma7Project({
          name: 'app',
          devDependencies: { prisma: '^7.4.0' },
          dependencies: { '@prisma/client': '^7.4.0', dotenv: '^16.0.0' },
        });

        const run = await harness().run(prisma7Argv(), { cwd: projectDir });

        expect(run.exitCode).toBe(0);
        expect(calls[0]?.args).toEqual(['add', '@prisma/orm-postgres', 'pg']);
        expect(calls[1]?.args).toEqual(['add', 'dotenv']);
        expect(calls[2]?.args).toContain('@prisma/prisma7@7');
      },
      timeouts.coldTransformImport,
    );

    it(
      'leaves @prisma/client alone when it is already on the Prisma 7 line',
      async () => {
        writePrisma7Project({
          name: 'app',
          devDependencies: { prisma: '^7.4.0' },
          dependencies: { '@prisma/client': '^7.4.0' },
        });

        const run = await harness().run(prisma7Argv(), { cwd: projectDir });

        expect(run.exitCode).toBe(0);
        expect(calls[0]?.args).toEqual(['add', '@prisma/orm-postgres', 'dotenv', 'pg']);
        expect(calls[1]?.args).toContain('@prisma/prisma7@7');
      },
      timeouts.coldTransformImport,
    );

    it.each([
      ['never declared @prisma/client', {}],
      ['declares @prisma/client through the workspace', { '@prisma/client': 'workspace:*' }],
    ])(
      'does not add @prisma/client when the project %s',
      async (_case, dependencies) => {
        writePrisma7Project({
          name: 'app',
          devDependencies: { prisma: '^7.4.0' },
          dependencies,
        });

        const run = await harness().run(prisma7Argv(), { cwd: projectDir });

        expect(run.exitCode).toBe(0);
        expect(calls[0]?.args).toEqual(['add', '@prisma/orm-postgres', 'dotenv', 'pg']);
        expect(calls[1]?.args).toContain('@prisma/prisma7@7');
      },
      timeouts.coldTransformImport,
    );

    it(
      'installs only the usual packages when @prisma/prisma7 is already declared',
      async () => {
        writePrisma7Project({
          name: 'app',
          devDependencies: { prisma: '^8.0.0', '@prisma/prisma7': '^7.10.0' },
        });

        const run = await harness().run(prisma7Argv().slice(0, 4), { cwd: projectDir });

        expect(run.exitCode).toBe(0);
        expect(calls.map((call) => call.args)).toEqual([
          ['add', '@prisma/orm-postgres', 'dotenv', 'pg'],
          ['add', '-D', 'prisma@latest', '@types/node'],
        ]);
      },
      timeouts.coldTransformImport,
    );
  });

  describe('a host with no package-manager runner', () => {
    it(
      'reports the install failure rather than pretending it installed',
      async () => {
        const run = await createTestCli({ commands, groups }).run([...scaffoldArgv(), '--json'], {
          cwd: projectDir,
        });

        expect(run.exitCode).toBe(2);
        expect(run.envelope).toMatchObject({
          error: { code: 'CLI.INIT_INSTALL_FAILED' },
        });
      },
      timeouts.coldTransformImport,
    );
  });
});
