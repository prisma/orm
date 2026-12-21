import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { PackageManagerRunner } from '@prisma/cli-engine';
import { createTestCli } from '@prisma/cli-engine/testing';
import { timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BIN_COMMANDS, BIN_GROUPS } from '../../src/orm/cli';
import { initWarningDiagnostics, initWarnings } from '../helpers/init-warnings';
import { createTestProjectDir } from '../utils/test-project-dir';

let projectDir: string;
let calls: Array<{ readonly file: string; readonly args: readonly string[] }>;

const runner: PackageManagerRunner = async (request) => {
  calls.push({ file: request.file, args: [...request.args] });
  return { exitCode: 0, stderr: '' };
};

beforeEach(() => {
  projectDir = createTestProjectDir('orm-init-scaffold');
  calls = [];
});

afterEach(() => {
  rmSync(projectDir, { recursive: true, force: true });
});

/** A runner that records each `add` in package.json, as a real package manager does. */
const addingDependencies: PackageManagerRunner = async (request) => {
  calls.push({ file: request.file, args: [...request.args] });
  const [command, ...rest] = request.args;
  if (command === 'add') {
    const dev = rest.includes('-D');
    const field = dev ? 'devDependencies' : 'dependencies';
    const manifestPath = join(projectDir, 'package.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));
    const added = Object.fromEntries(
      rest.filter((arg) => !arg.startsWith('-')).map((spec) => [spec, '*']),
    );
    manifest[field] = { ...manifest[field], ...added };
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf-8');
  }
  return { exitCode: 0, stderr: '' };
};

function harness() {
  return createTestCli({
    commands: BIN_COMMANDS,
    groups: BIN_GROUPS,
    version: '8.0.0-rc.45',
    packageManagerRunner: runner,
  });
}

function scaffoldArgv(...extra: string[]): string[] {
  return ['orm', 'init', '--target', 'postgres', '--authoring', 'psl', ...extra];
}

const SKIP_ALL = ['--skip-install'] as const;

/**
 * The emit step spawns the project-local `@prisma/cli` bin, which the mocked
 * package-manager runner never installs — seed a no-op stand-in for runs that
 * do not pass `--skip-install`.
 */
function installFakeProjectLocalCli(dir: string): void {
  const packageDir = join(dir, 'node_modules/prisma');
  mkdirSync(join(packageDir, 'bin'), { recursive: true });
  writeFileSync(
    join(packageDir, 'package.json'),
    JSON.stringify({
      name: 'prisma',
      version: '0.0.0-test',
      type: 'module',
      bin: { prisma: './bin/prisma.mjs' },
    }),
  );
  writeFileSync(join(packageDir, 'bin/prisma.mjs'), '');
}

describe('init scaffold', () => {
  describe('the files it merges with', () => {
    it(
      'reports the tsconfig merge and keeps the options the project already had',
      async () => {
        writeFileSync(
          join(projectDir, 'tsconfig.json'),
          '{\n  // a comment JSONC tolerates\n  "compilerOptions": { "strict": true }\n}\n',
          'utf-8',
        );

        const run = await harness().run(scaffoldArgv(...SKIP_ALL), { cwd: projectDir });
        const merged = readFileSync(join(projectDir, 'tsconfig.json'), 'utf-8');

        expect(run.exitCode).toBe(0);
        expect(merged).toContain('"strict": true');
        expect(run.presented?.diagnostics).toContainEqual({
          code: 'CLI.INIT_TSCONFIG_UPDATED',
          severity: 'info',
          summary: 'Updated tsconfig.json with required compiler options.',
          nextActions: [],
        });
      },
      timeouts.coldTransformImport,
    );

    it(
      'leaves a nodenext project on nodenext and scaffolds a db.ts that resolves there',
      async () => {
        writeFileSync(
          join(projectDir, 'tsconfig.json'),
          JSON.stringify(
            { compilerOptions: { module: 'nodenext', moduleResolution: 'nodenext' } },
            null,
            2,
          ),
          'utf-8',
        );

        const run = await harness().run(scaffoldArgv(...SKIP_ALL), { cwd: projectDir });
        const merged = JSON.parse(readFileSync(join(projectDir, 'tsconfig.json'), 'utf-8'));
        const db = readFileSync(join(projectDir, 'src/prisma/db.ts'), 'utf-8');

        expect(run.exitCode).toBe(0);
        expect(merged.compilerOptions).toMatchObject({
          module: 'nodenext',
          moduleResolution: 'nodenext',
          resolveJsonModule: true,
        });
        expect(db).toContain("from './contract.d.js'");
      },
      timeouts.coldTransformImport,
    );

    it(
      'moves a nodenext project with no package.json type to bundler, where its CommonJS db.ts typechecks',
      async () => {
        writeFileSync(
          join(projectDir, 'tsconfig.json'),
          JSON.stringify({ compilerOptions: { module: 'nodenext', moduleResolution: 'nodenext' } }),
          'utf-8',
        );
        writeFileSync(
          join(projectDir, 'package.json'),
          JSON.stringify({ name: 'app', dependencies: { express: '5.0.0' } }),
          'utf-8',
        );

        const run = await harness().run(scaffoldArgv(...SKIP_ALL), { cwd: projectDir });
        const merged = JSON.parse(readFileSync(join(projectDir, 'tsconfig.json'), 'utf-8'));
        const manifest = JSON.parse(readFileSync(join(projectDir, 'package.json'), 'utf-8'));

        expect(run.exitCode).toBe(0);
        expect(manifest.type).toBeUndefined();
        expect(merged.compilerOptions).toMatchObject({
          module: 'preserve',
          moduleResolution: 'bundler',
        });
      },
      timeouts.coldTransformImport,
    );

    it(
      'synthesises a manifest for a bare directory and says so',
      async () => {
        const run = await harness().run(scaffoldArgv(...SKIP_ALL), { cwd: projectDir });
        const manifest = JSON.parse(readFileSync(join(projectDir, 'package.json'), 'utf-8'));

        expect(manifest).toMatchObject({ private: true, type: 'module' });
        expect(initWarnings(run)).toEqual(
          expect.arrayContaining([expect.stringContaining('created a minimal one')]),
        );
      },
      timeouts.coldTransformImport,
    );

    it(
      'keeps the module type of an existing project that declares dependencies, and says why',
      async () => {
        writeFileSync(
          join(projectDir, 'package.json'),
          `${JSON.stringify({ name: 'app', dependencies: { express: '^5.0.0' } }, null, 2)}\n`,
          'utf-8',
        );

        const run = await harness().run(scaffoldArgv(...SKIP_ALL), { cwd: projectDir });
        const manifest = JSON.parse(readFileSync(join(projectDir, 'package.json'), 'utf-8'));

        expect(manifest).not.toHaveProperty('type');
        expect(initWarnings(run)).toEqual(
          expect.arrayContaining([
            expect.stringMatching(
              /^package\.json declares no "type".*MODULE_TYPELESS_PACKAGE_JSON warning/,
            ),
          ]),
        );
      },
      timeouts.coldTransformImport,
    );

    it(
      'sets the module type of a TypeScript project that declares only devDependencies',
      async () => {
        writeFileSync(
          join(projectDir, 'package.json'),
          `${JSON.stringify({ name: 'app', devDependencies: { typescript: '^5.9.0', tsx: '^4.0.0' } }, null, 2)}\n`,
          'utf-8',
        );

        await harness().run(scaffoldArgv(...SKIP_ALL), { cwd: projectDir });
        const manifest = JSON.parse(readFileSync(join(projectDir, 'package.json'), 'utf-8'));

        expect(manifest).toMatchObject({ type: 'module' });
      },
      timeouts.coldTransformImport,
    );

    it(
      'sets the module type of a manifest that declares no dependencies yet',
      async () => {
        writeFileSync(
          join(projectDir, 'package.json'),
          `${JSON.stringify({ name: 'app' }, null, 2)}\n`,
          'utf-8',
        );

        await harness().run(scaffoldArgv(...SKIP_ALL), { cwd: projectDir });
        const manifest = JSON.parse(readFileSync(join(projectDir, 'package.json'), 'utf-8'));

        expect(manifest).toMatchObject({ type: 'module' });
      },
      timeouts.coldTransformImport,
    );

    it(
      'sets the module type of a new app whose only dependencies are the ones init installs',
      async () => {
        writeFileSync(
          join(projectDir, 'package.json'),
          `${JSON.stringify({ name: 'app' }, null, 2)}\n`,
          'utf-8',
        );
        installFakeProjectLocalCli(projectDir);

        const run = await createTestCli({
          commands: BIN_COMMANDS,
          groups: BIN_GROUPS,
          version: '8.0.0-rc.45',
          packageManagerRunner: addingDependencies,
        }).run([...scaffoldArgv(), '--json'], { cwd: projectDir });
        const manifest = JSON.parse(readFileSync(join(projectDir, 'package.json'), 'utf-8'));

        expect(run.envelope).toMatchObject({ ok: true });
        expect(manifest.dependencies).toHaveProperty('dotenv');
        expect(manifest).toMatchObject({ type: 'module' });
      },
      timeouts.coldTransformImport,
    );

    it(
      'writes a package.json beside a deno.json, since Prisma does not support Deno',
      async () => {
        writeFileSync(join(projectDir, 'deno.json'), '{}\n', 'utf-8');

        const run = await harness().run(scaffoldArgv(...SKIP_ALL), { cwd: projectDir });

        expect(run.exitCode).toBe(0);
        expect(run.presented?.data).toMatchObject({
          filesWritten: expect.arrayContaining(['package.json']),
        });
      },
      timeouts.coldTransformImport,
    );

    it(
      'writes a README only when the project has a source entrypoint and no README',
      async () => {
        mkdirSync(join(projectDir, 'src'), { recursive: true });
        writeFileSync(join(projectDir, 'src/index.ts'), 'export {}\n', 'utf-8');

        const run = await harness().run(scaffoldArgv(...SKIP_ALL), { cwd: projectDir });

        expect(run.presented?.data).toMatchObject({
          filesWritten: expect.arrayContaining(['README.md']),
        });
      },
      timeouts.coldTransformImport,
    );

    it(
      'leaves an existing README alone and warns',
      async () => {
        mkdirSync(join(projectDir, 'src'), { recursive: true });
        writeFileSync(join(projectDir, 'src/index.ts'), 'export {}\n', 'utf-8');
        writeFileSync(join(projectDir, 'README.md'), '# mine\n', 'utf-8');

        const run = await harness().run(scaffoldArgv(...SKIP_ALL), { cwd: projectDir });

        expect(readFileSync(join(projectDir, 'README.md'), 'utf-8')).toBe('# mine\n');
        expect(initWarnings(run)).toEqual(
          expect.arrayContaining([expect.stringContaining('README.md already exists')]),
        );
      },
      timeouts.coldTransformImport,
    );
  });

  describe('an absolute schema path', () => {
    it(
      'writes the schema at that path and lists it relative to the working directory',
      async () => {
        const schemaPath = join(projectDir, 'db/contract.prisma');

        const run = await harness().run(scaffoldArgv(...SKIP_ALL, '--schema-path', schemaPath), {
          cwd: projectDir,
        });

        expect(run.exitCode).toBe(0);
        expect(existsSync(schemaPath)).toBe(true);
        expect(run.presented?.data).toMatchObject({
          filesWritten: expect.arrayContaining(['db/contract.prisma']),
        });
        expect(run.presented?.data).not.toMatchObject({
          filesWritten: expect.arrayContaining([schemaPath]),
        });
      },
      timeouts.coldTransformImport,
    );
  });

  describe('the skill-sync wiring it does not write', () => {
    it(
      'adds no postinstall script and no skill gitignore entries',
      async () => {
        const run = await harness().run(scaffoldArgv('--skip-install'), { cwd: projectDir });
        const manifest = JSON.parse(readFileSync(join(projectDir, 'package.json'), 'utf-8'));
        const gitignore = readFileSync(join(projectDir, '.gitignore'), 'utf-8');

        expect(run.exitCode).toBe(0);
        expect(manifest.scripts?.postinstall).toBeUndefined();
        expect(gitignore).not.toContain('skills/prisma-8/');
      },
      timeouts.coldTransformImport,
    );
  });

  describe('the files it removes', () => {
    it(
      'deletes a retired agent-skill directory even on a first run, leaving an installed skill alone',
      async () => {
        const retired = join(projectDir, '.claude/skills/prisma-next-queries');
        mkdirSync(retired, { recursive: true });
        writeFileSync(join(retired, 'SKILL.md'), '# stale\n', 'utf-8');
        const installed = join(projectDir, '.agents/skills/prisma-8');
        mkdirSync(installed, { recursive: true });
        writeFileSync(join(installed, 'SKILL.md'), '# installed\n', 'utf-8');

        const run = await harness().run(scaffoldArgv(...SKIP_ALL), { cwd: projectDir });

        expect(run.exitCode).toBe(0);
        expect(run.presented?.data).toMatchObject({
          filesDeleted: ['.claude/skills/prisma-next-queries'],
        });
        expect(existsSync(retired)).toBe(false);
        expect(existsSync(join(installed, 'SKILL.md'))).toBe(true);
      },
      timeouts.coldTransformImport,
    );

    it(
      'calls the removed paths what they are, not stale contract artifacts',
      async () => {
        mkdirSync(join(projectDir, '.agents/skills/prisma-next-runtime'), { recursive: true });

        const run = await harness().run(scaffoldArgv(...SKIP_ALL), {
          cwd: projectDir,
          isTty: { stdout: true },
        });
        const tree = (run.presented?.presentation.human ?? []).find(
          (block) => block.kind === 'tree',
        );

        expect(JSON.stringify(tree)).not.toContain('stale contract artifacts');
        expect(JSON.stringify(tree)).toContain('.agents/skills/prisma-next-runtime');
      },
      timeouts.coldTransformImport,
    );
  });

  describe('a write that fails midway', () => {
    it(
      'names the files it had already written',
      async () => {
        // A directory where a file belongs is the portable way to make one
        // write fail: `writeFileSync` raises EISDIR whatever the permissions.
        mkdirSync(join(projectDir, '.env.example'), { recursive: true });

        const run = await harness().run([...scaffoldArgv(...SKIP_ALL), '--json'], {
          cwd: projectDir,
        });

        expect(run.exitCode).toBe(2);
        expect(run.envelope).toMatchObject({
          ok: false,
          error: {
            code: 'CLI.INIT_WRITE_FAILED',
            meta: {
              path: '.env.example',
              filesWritten: [
                'src/prisma/contract.prisma',
                'prisma.config.ts',
                'src/prisma/db.ts',
                'prisma-8.md',
              ],
            },
          },
        });
      },
      timeouts.coldTransformImport,
    );
  });

  describe('the dependencies it asks for', () => {
    it(
      'leaves @types/node alone when the project already pins it',
      async () => {
        writeFileSync(
          join(projectDir, 'package.json'),
          `${JSON.stringify({ name: 'app', devDependencies: { '@types/node': '^18' } }, null, 2)}\n`,
          'utf-8',
        );
        installFakeProjectLocalCli(projectDir);

        const run = await harness().run([...scaffoldArgv(), '--json'], { cwd: projectDir });

        expect(run.envelope).toMatchObject({ ok: true });
        expect(run.exitCode).toBe(0);
        expect(calls.slice(1).map((call) => call.args)).toEqual([
          ['add', '-D', 'prisma@8.0.0-rc.45'],
        ]);
      },
      timeouts.coldTransformImport,
    );

    it(
      'warns that a surrounding pnpm catalog decides the versions, under catalogMode prefer',
      async () => {
        writeFileSync(join(projectDir, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n", 'utf-8');
        writeFileSync(
          join(projectDir, 'pnpm-workspace.yaml'),
          "packages:\n  - '.'\ncatalogMode: prefer\ncatalog:\n  dotenv: 16.4.5\n",
          'utf-8',
        );

        const run = await harness().run(scaffoldArgv(), { cwd: projectDir });

        expect(initWarningDiagnostics(run)).toEqual(
          expect.arrayContaining([
            {
              code: 'CLI.INIT_PNPM_CATALOG_OVERRIDE',
              summary: expect.stringContaining('dotenv: 16.4.5'),
            },
          ]),
        );
      },
      timeouts.coldTransformImport,
    );
  });

  describe('the optional database probe', () => {
    it(
      'warns when DATABASE_URL is not set',
      async () => {
        const run = await harness().run(scaffoldArgv('--probe-db', ...SKIP_ALL), {
          cwd: projectDir,
        });

        expect(run.exitCode).toBe(0);
        expect(initWarningDiagnostics(run)).toEqual(
          expect.arrayContaining([
            {
              code: 'CLI.INIT_PROBE_FAILED',
              summary: expect.stringContaining('DATABASE_URL'),
            },
          ]),
        );
      },
      timeouts.coldTransformImport,
    );

    it(
      'errors under --strict-probe when the probe cannot run',
      async () => {
        const run = await harness().run(
          [...scaffoldArgv('--probe-db', '--strict-probe', ...SKIP_ALL), '--json'],
          {
            cwd: projectDir,
          },
        );

        expect(run.exitCode).toBe(2);
        expect(run.envelope).toMatchObject({
          ok: false,
          error: { code: 'CLI.INIT_PROBE_FAILED' },
        });
      },
      timeouts.coldTransformImport,
    );
  });
});
