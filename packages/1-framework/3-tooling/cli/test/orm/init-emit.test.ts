import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** What `createRequire(…).resolve` answers in this process; the real resolution when unset. */
const processResolution = vi.hoisted((): { answer: string | undefined } => ({ answer: undefined }));

vi.mock('node:module', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:module')>();
  const createRequire: typeof real.createRequire = (from) => {
    const require = real.createRequire(from);
    const { answer } = processResolution;
    return answer === undefined
      ? require
      : Object.assign(() => undefined, require, { resolve: () => answer });
  };
  return { ...real, createRequire, default: { ...real, createRequire } };
});
// Test files share loaded modules, so an earlier one may have loaded this module without the mock.
vi.resetModules();
const { emitScaffoldedContract } = await import('../../src/orm/init-emit');
afterAll(() => vi.resetModules());

let projectDir: string;

beforeEach(() => {
  projectDir = mkdtempSync(join(tmpdir(), 'init-emit-subprocess-'));
  writeFileSync(
    join(projectDir, 'package.json'),
    JSON.stringify({ name: 'scaffolded-app', private: true, type: 'module' }),
  );
});

afterEach(() => {
  processResolution.answer = undefined;
  rmSync(projectDir, { recursive: true, force: true });
});

/**
 * Installs a fake `prisma` package into the project's `node_modules`,
 * with a bin entry pointing at the given script — the shape the registry
 * package has, without the registry.
 */
function installFakePrismaCli(
  binSource: string,
  bin: string | Record<string, string> = { prisma: './bin/prisma.mjs' },
): void {
  const packageDir = join(projectDir, 'node_modules/prisma');
  mkdirSync(join(packageDir, 'bin'), { recursive: true });
  writeFileSync(
    join(packageDir, 'package.json'),
    JSON.stringify({
      name: 'prisma',
      version: '0.0.0-test',
      type: 'module',
      bin,
    }),
  );
  writeFileSync(join(packageDir, 'bin/prisma.mjs'), binSource);
}

async function emitFailure(): Promise<Error> {
  try {
    await emitScaffoldedContract({ cwd: projectDir });
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    return error as Error;
  }
  throw new Error('emitScaffoldedContract resolved, expected it to reject');
}

describe('emitScaffoldedContract', () => {
  it(
    'runs the project-local prisma bin with `contract emit` in the project directory',
    async () => {
      installFakePrismaCli(
        [
          "import { writeFileSync } from 'node:fs';",
          "writeFileSync('emit-invocation.json', JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }));",
          '',
        ].join('\n'),
      );

      await emitScaffoldedContract({ cwd: projectDir });

      const invocation = JSON.parse(
        readFileSync(join(projectDir, 'emit-invocation.json'), 'utf-8'),
      ) as { argv: string[]; cwd: string };
      expect(invocation.argv).toEqual(['contract', 'emit', '--json']);
      expect(realpathSync(invocation.cwd)).toBe(realpathSync(projectDir));
    },
    timeouts.databaseOperation,
  );

  it(
    'reports the error envelope the child printed instead of whatever stderr said last',
    async () => {
      const envelope = {
        ok: false,
        commandId: 'contract.emit',
        error: {
          code: 'CLI.CONFIG_UNREADABLE',
          summary: 'prisma.config.ts could not be evaluated: prisma7Schema is not a function',
          why: 'The config imports prisma7Schema from a package that does not export it.',
        },
        exitCode: 2,
      };
      installFakePrismaCli(
        [
          `process.stdout.write(${JSON.stringify(`${JSON.stringify(envelope)}\n`)});`,
          "process.stderr.write('Prisma agent skills are out of date. Run: prisma skills sync\\n');",
          'process.exit(2);',
        ].join('\n'),
      );

      const error = await emitFailure();

      expect(error.message).toBe(
        '`prisma contract emit` exited with code 2: CLI.CONFIG_UNREADABLE: prisma.config.ts could not be evaluated: prisma7Schema is not a function — The config imports prisma7Schema from a package that does not export it.',
      );
      expect(error.message).not.toContain('skills');
    },
    timeouts.databaseOperation,
  );

  it(
    'throws the tail of the child stderr, redacted, when the child exits non-zero',
    async () => {
      const lines = Array.from({ length: 40 }, (_, i) => `line-${String(i).padStart(2, '0')}`);
      installFakePrismaCli(
        [
          `for (const line of ${JSON.stringify(lines)}) process.stderr.write(line + '\\n');`,
          "process.stderr.write('could not reach https://alice:hunter2@registry.example.com/\\n');",
          'process.exit(3);',
          '',
        ].join('\n'),
      );

      const error = await emitFailure();

      expect(error.message).toContain('line-39');
      expect(error.message).not.toContain('line-00');
      expect(error.message).toContain('https://****:****@registry.example.com/');
      expect(error.message).not.toContain('hunter2');
      expect(error.message).toContain('3');
    },
    timeouts.databaseOperation,
  );

  it(
    'falls back to the child stdout when stderr carried nothing',
    async () => {
      installFakePrismaCli(
        [
          "process.stdout.write('emit blew up, reported on stdout\\n');",
          'process.exit(1);',
          '',
        ].join('\n'),
      );

      const error = await emitFailure();

      expect(error.message).toContain('emit blew up, reported on stdout');
    },
    timeouts.databaseOperation,
  );

  it(
    'accepts a string-form bin field',
    async () => {
      installFakePrismaCli(
        [
          "import { writeFileSync } from 'node:fs';",
          "writeFileSync('emit-invocation.json', JSON.stringify({ argv: process.argv.slice(2) }));",
          '',
        ].join('\n'),
        './bin/prisma.mjs',
      );

      await emitScaffoldedContract({ cwd: projectDir });

      const invocation = JSON.parse(
        readFileSync(join(projectDir, 'emit-invocation.json'), 'utf-8'),
      ) as { argv: string[] };
      expect(invocation.argv).toEqual(['contract', 'emit', '--json']);
    },
    timeouts.databaseOperation,
  );

  it(
    'names the signal when the child is killed instead of exiting',
    async () => {
      installFakePrismaCli("process.kill(process.pid, 'SIGKILL');\n");

      const error = await emitFailure();

      expect(error.message).toContain('SIGKILL');
    },
    timeouts.databaseOperation,
  );

  it(
    'names the manifest path when the installed manifest is not valid JSON',
    async () => {
      const manifestPath = join(projectDir, 'node_modules/prisma/package.json');
      installFakePrismaCli('');
      writeFileSync(manifestPath, '{ not json');

      const error = await emitFailure();

      expect(error.message).toContain(manifestPath);
      expect(error.message).toMatch(/not valid JSON/);
    },
    timeouts.databaseOperation,
  );

  it(
    'reports that prisma is not installed in the project or above it',
    async () => {
      const error = await emitFailure();

      expect(error.message).toMatch(/`prisma` is not installed/);
      expect(error.message).toContain(projectDir);
    },
    timeouts.databaseOperation,
  );

  it(
    'runs the installed prisma when the process resolves another copy, as Bun does after installing into a new folder',
    async () => {
      installFakePrismaCli("process.stderr.write('ran the installed copy'); process.exit(1);\n");
      const cached = join(projectDir, 'cache/prisma/package.json');
      mkdirSync(join(projectDir, 'cache/prisma'), { recursive: true });
      writeFileSync(cached, JSON.stringify({ name: 'prisma', bin: './bin.mjs' }));
      writeFileSync(
        join(projectDir, 'cache/prisma/bin.mjs'),
        "process.stderr.write('ran the cached copy'); process.exit(1);\n",
      );
      processResolution.answer = cached;

      const error = await emitFailure();

      expect(error.message).toContain('ran the installed copy');
    },
    timeouts.databaseOperation,
  );

  it(
    'reports an installed prisma that declares no bin',
    async () => {
      const packageDir = join(projectDir, 'node_modules/prisma');
      mkdirSync(packageDir, { recursive: true });
      writeFileSync(
        join(packageDir, 'package.json'),
        JSON.stringify({ name: 'prisma', version: '0.0.0-test' }),
      );

      const error = await emitFailure();

      expect(error.message).toMatch(/declares no `prisma` bin/);
    },
    timeouts.databaseOperation,
  );
});
