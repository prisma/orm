import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { MountedTree, PackageManagerId, PackageManagerRunner } from '@prisma/cli-engine';
import { createTestCli } from '@prisma/cli-engine/testing';
import { timeouts } from '@repo/test-utils';
import { basename, join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BIN_COMMANDS, BIN_GROUPS } from '../../src/orm/cli';
import { createInitCommand } from '../../src/orm/init';
import { importFromProject } from '../../src/orm/project-modules';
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

const PNPM_WORKSPACE_LEAK =
  'ERR_PNPM_WORKSPACE_PKG_NOT_FOUND  In : "@prisma/orm-postgres@workspace:*" is in the dependencies but no package named "@prisma/orm-postgres" is present in the workspace';

beforeEach(() => {
  projectDir = createTestProjectDir('orm-init-install');
  calls = [];
  script = [];
  emit.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  rmSync(projectDir, { recursive: true, force: true });
});

const runner: PackageManagerRunner = async (request) => {
  calls.push({ file: request.file, args: [...request.args], cwd: request.cwd });
  return script.shift() ?? { exitCode: 0, stderr: '' };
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

function envelopeOf(run: { readonly json: readonly { readonly kind: string }[] }) {
  const terminal = run.json.at(-1);
  return terminal !== undefined && terminal.kind === 'result'
    ? Reflect.get(terminal, 'envelope')
    : undefined;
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

  function cliAndFacadeAt(facadeVersion: string, peerRange: string): void {
    installedAt('prisma', '8.1.2', { dependencies: { '@prisma/cli-engine': '0.1.1' } });
    installedAt('@prisma/orm-postgres', facadeVersion, {
      peerDependencies: { '@prisma/orm-framework': peerRange, pg: '^8.22.0' },
    });
    installedAt('@prisma/orm-framework', '8.1.0');
  }

  const engineCall = () =>
    calls.find((call) => call.args.some((arg) => arg.startsWith('@prisma/cli-engine')));

  it.each([
    ['below GA', '8.1.0-ea.0'],
    ['at GA', '8.1.0'],
  ])(
    'leaves the prisma line as prisma@latest wrote it beside a database package %s',
    async (_level, facadeVersion) => {
      cliAndFacadeAt(facadeVersion, '~8.1.0');

      const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

      const cli = calls.find((call) => call.args.includes('prisma@latest'));
      expect({ exitCode: run.exitCode, cli: cli?.args, engine: engineCall() }).toEqual({
        exitCode: 0,
        cli: ['add', '-D', 'prisma@latest', '@types/node'],
        engine: undefined,
      });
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
      const warnings: unknown = Reflect.get(run.presented?.data ?? {}, 'warnings');
      expect(Array.isArray(warnings)).toBe(true);
      expect(JSON.stringify(warnings)).not.toContain('cli-engine');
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
      expect(run.presented?.data).toMatchObject({
        warnings: expect.arrayContaining([
          "package.json lists @prisma/cli-engine. The prisma package already brings it, at the version it runs on, so you can remove that line unless the project's own code imports @prisma/cli-engine.",
        ]),
      });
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
    'completes at exit 4 with the install failure as a finding',
    async () => {
      script = [{ exitCode: 1, stderr: 'ENOTFOUND registry.npmjs.org' }];

      const run = await harness().run([...scaffoldArgv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(4);
      expect(envelopeOf(run)).toMatchObject({
        ok: true,
        exitCode: 4,
        diagnostics: [{ code: 'CLI.INIT_INSTALL_FAILED', severity: 'error' }],
      });
      expect(emit).not.toHaveBeenCalled();
      expect(skillCalls()).toEqual([]);
    },
    timeouts.coldTransformImport,
  );

  it(
    'completes at exit 4 with the files on disk when an install after the scaffold fails',
    async () => {
      script = [
        { exitCode: 0, stderr: '' },
        { exitCode: 1, stderr: 'ENOTFOUND registry.npmjs.org' },
      ];

      const run = await harness().run([...scaffoldArgv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(4);
      expect(calls.map((call) => call.args)).toEqual([
        ['add', '@prisma/orm-postgres', 'dotenv', 'pg'],
        ['add', '-D', 'prisma@latest', '@types/node'],
      ]);
      expect(run.presented?.data).toMatchObject({
        filesWritten: expect.arrayContaining(['prisma.config.ts', 'src/prisma/contract.prisma']),
        packagesInstalled: { status: 'failed' },
      });
      expect(envelopeOf(run)).toMatchObject({
        diagnostics: [
          {
            code: 'CLI.INIT_INSTALL_FAILED',
            meta: { filesWritten: expect.arrayContaining(['prisma.config.ts']) },
          },
        ],
      });
      expect(emit).not.toHaveBeenCalled();
    },
    timeouts.coldTransformImport,
  );

  it(
    'writes a document that says the install failed, not that it was skipped',
    async () => {
      script = [{ exitCode: 1, stderr: 'ENOTFOUND registry.npmjs.org' }];

      const run = await harness().run([...scaffoldArgv(), '--json'], { cwd: projectDir });

      expect(run.presented?.data).toMatchObject({
        ok: true,
        packagesInstalled: { status: 'failed', deps: [], devDeps: [] },
        contractEmitted: false,
      });
      expect(run.presented?.presentation.json).toMatchObject({
        nextSteps: expect.arrayContaining([
          expect.stringMatching(/Install the project dependencies.*failed/),
        ]),
      });
    },
    timeouts.coldTransformImport,
  );

  it(
    'completes at exit 5 when the contract emit fails after a good install',
    async () => {
      emit.mockRejectedValue(new Error('contract source is not readable'));

      const run = await harness().run([...scaffoldArgv(), '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(5);
      expect(envelopeOf(run)).toMatchObject({
        ok: true,
        exitCode: 5,
        diagnostics: [{ code: 'CLI.INIT_EMIT_FAILED', severity: 'error' }],
      });
      expect(run.presented?.data).toMatchObject({ contractEmitted: false });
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

      expect(run.exitCode).toBe(4);
      expect(envelopeOf(run)).toMatchObject({
        diagnostics: [{ code: 'CLI.INIT_INSTALL_FAILED' }],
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

        expect(run.exitCode).toBe(4);
        expect(envelopeOf(run)).toMatchObject({
          diagnostics: [{ code: 'CLI.INIT_INSTALL_FAILED' }],
        });
      },
      timeouts.coldTransformImport,
    );
  });
});
