import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

  function cliAndFacadeAt(facadeVersion: string, peerRange: string, cliVersion: string): void {
    installedAt('prisma', cliVersion, { dependencies: { '@prisma/cli-engine': '0.1.1' } });
    installedAt('@prisma/orm-postgres', facadeVersion, {
      peerDependencies: { '@prisma/orm-framework': peerRange, pg: '^8.22.0' },
    });
    installedAt('@prisma/orm-framework', peerRange.replace(/^[~^]/, ''));
  }

  const engineCall = () =>
    calls.find((call) => call.args.some((arg) => arg.startsWith('@prisma/cli-engine')));

  function writeCliLine(line: string): void {
    const manifestPath = join(projectDir, 'package.json');
    const manifest: Record<string, unknown> = JSON.parse(readFileSync(manifestPath, 'utf-8'));
    manifest['devDependencies'] = { prisma: line };
    writeFileSync(manifestPath, `${JSON.stringify(manifest)}\n`, 'utf-8');
  }

  function askedCli(args: readonly string[]): string | undefined {
    return args.find((arg) => arg.startsWith('prisma@'))?.slice('prisma@'.length);
  }

  /** Writes the `prisma` line as pnpm does: a caret on the installed version for a dist-tag. */
  function pnpmWritesCliLine(installed: string): void {
    onRun = (args) => {
      const asked = askedCli(args);
      if (asked !== undefined) writeCliLine(asked === 'latest' ? `^${installed}` : asked);
      return undefined;
    };
  }

  /** Writes the `prisma` line as npm does: its save prefix on a dist-tag and on an exact version. */
  function npmWritesCliLine(installed: string): void {
    onRun = (args) => {
      const asked = askedCli(args);
      if (asked !== undefined) writeCliLine(/^[~^]/.test(asked) ? asked : `^${installed}`);
      return undefined;
    };
  }

  const cliCalls = () => calls.filter((call) => call.args.some((arg) => arg.startsWith('prisma@')));

  function cliLine(): string | undefined {
    const manifest: { readonly devDependencies?: Record<string, string> } = JSON.parse(
      readFileSync(join(projectDir, 'package.json'), 'utf-8'),
    );
    return manifest.devDependencies?.['prisma'];
  }

  it.each([
    [
      'at GA',
      '8.1.0',
      '~8.1.0',
      '8.1.2',
      '^8.1.2',
      [['add', '-D', 'prisma@latest', '@types/node']],
    ],
    [
      'below GA',
      '8.1.0-ea.0',
      '~8.1.0',
      '8.1.2',
      '~8.1.2',
      [
        ['add', '-D', 'prisma@latest', '@types/node'],
        ['add', '-D', 'prisma@~8.1.2'],
      ],
    ],
    [
      'naming its peers at exact versions',
      '8.0.0-rc.28',
      '8.0.0-rc.28',
      '8.0.0-rc.37',
      '8.0.0-rc.37',
      [
        ['add', '-D', 'prisma@latest', '@types/node'],
        ['add', '-D', 'prisma@8.0.0-rc.37'],
      ],
    ],
  ])(
    'writes the prisma line with the same kind of range as a database package %s',
    async (_level, facadeVersion, peerRange, cliVersion, line, cli) => {
      cliAndFacadeAt(facadeVersion, peerRange, cliVersion);
      pnpmWritesCliLine(cliVersion);

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect({
        exitCode: run.exitCode,
        cli: cliCalls().map((call) => call.args),
        line: cliLine(),
        devDeps: run.presented?.data,
        engine: engineCall(),
      }).toMatchObject({
        exitCode: 0,
        cli,
        line,
        devDeps: { packagesInstalled: { devDeps: [`prisma@${line}`, '@types/node'] } },
        engine: undefined,
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'writes a tilde on prisma beside a GA database package the project already lists, as on its ORM lines',
    async () => {
      writeFileSync(
        join(projectDir, 'package.json'),
        `${JSON.stringify({ name: 'app', dependencies: { '@prisma/orm-postgres': '^8.1.0' } })}\n`,
        'utf-8',
      );
      cliAndFacadeAt('8.1.0', '~8.1.0', '8.1.2');
      pnpmWritesCliLine('8.1.2');

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect({ exitCode: run.exitCode, line: cliLine() }).toEqual({ exitCode: 0, line: '~8.1.2' });
    },
    timeouts.coldTransformImport,
  );

  it(
    'reports the prisma line the package manager wrote, and warns when it is not the one init asked for',
    async () => {
      cliAndFacadeAt('8.0.0-rc.28', '8.0.0-rc.28', '8.0.0-rc.37');
      npmWritesCliLine('8.0.0-rc.37');

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      expect({
        exitCode: run.exitCode,
        cli: cliCalls().map((call) => call.args),
        line: cliLine(),
        output: run.presented?.data,
      }).toMatchObject({
        exitCode: 0,
        cli: [
          ['add', '-D', 'prisma@latest', '@types/node'],
          ['add', '-D', 'prisma@8.0.0-rc.37'],
        ],
        line: '^8.0.0-rc.37',
        output: { packagesInstalled: { devDeps: ['prisma@^8.0.0-rc.37', '@types/node'] } },
      });
      expect(initWarnings(run)).toContainEqual(
        expect.stringContaining(
          'package.json lists prisma at ^8.0.0-rc.37, but init asked for 8.0.0-rc.37',
        ),
      );
    },
    timeouts.coldTransformImport,
  );

  it(
    'fails at exit 2 when the install that writes the prisma line fails, leaving the line the first install wrote',
    async () => {
      cliAndFacadeAt('8.1.0-ea.0', '~8.1.0', '8.1.2');
      onRun = (args) => {
        const asked = askedCli(args);
        if (asked === 'latest') writeCliLine('^8.1.2');
        return asked === '~8.1.2' ? { exitCode: 1, stderr: 'ENOTFOUND registry' } : undefined;
      };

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
      pnpmWritesCliLine('8.1.2');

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
          devDeps: ['prisma@latest', '@types/node'],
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
              devDeps: ['prisma@latest', '@types/node'],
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
