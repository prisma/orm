import { closeSync, openSync } from 'node:fs';
import { DOCS_BASE } from '@internal/utils/structured-error';
import type { HostProcess, LoadedConfig } from '@prisma/cli-engine';
import { createTestCli } from '@prisma/cli-engine/testing';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import {
  BIN_COMMANDS,
  BIN_GROUPS,
  createOrmCli,
  runOrmCli,
  runtimeFromProcess,
} from '../../src/orm/cli';
import { ormCommandFamily } from '../../src/orm/family';
import { erroredEnvelope } from '../helpers/envelope';
import { createTestProjectDir } from '../utils/test-project-dir';

function recordingLoader(): {
  readonly asked: string[];
  readonly loadConfig: (configPath?: string) => Promise<LoadedConfig>;
} {
  const asked: string[] = [];
  return {
    asked,
    loadConfig: (configPath) => {
      asked.push(configPath ?? '(none)');
      return Promise.resolve({ files: [], diagnostics: [] });
    },
  };
}

function harness(loadConfig: (configPath?: string) => Promise<LoadedConfig>) {
  return createTestCli({
    commandFamilies: [ormCommandFamily],
    commands: BIN_COMMANDS,
    groups: BIN_GROUPS,
    loadConfig,
  });
}

describe('the --config flag', () => {
  it('hands the separated path to the loader', async () => {
    const loader = recordingLoader();

    await harness(loader.loadConfig).run(['migration', 'list', '--config', 'custom.ts']);

    expect(loader.asked).toEqual(['custom.ts']);
  });

  it('hands the attached --config=<path> to the loader', async () => {
    const loader = recordingLoader();

    await harness(loader.loadConfig).run(['migration', 'list', '--config=/abs/custom.ts']);

    expect(loader.asked).toEqual(['/abs/custom.ts']);
  });

  it('asks for the default file when no path is given', async () => {
    const loader = recordingLoader();

    await harness(loader.loadConfig).run(['migration', 'list']);

    expect(loader.asked).toEqual(['(none)']);
  });
});

describe('the orm command family', () => {
  it('carries the orm config section', () => {
    expect(ormCommandFamily.configSection?.name).toBe('orm');
  });

  it('links a failure the engine settles to the error reference by the address the engine derives', async () => {
    const run = await harness(recordingLoader().loadConfig).run(['migration', 'list', '--json']);
    const error = erroredEnvelope(run).error;

    expect(error.code).toBe('CLI.CONFIG_SECTION_INVALID');
    expect(error.docsUrl).toBe(`${DOCS_BASE}/${error.code}`);
  });

  it('retires the removed verb, db migrate --show and --from, the five removed status flags and the Prisma 7 commands, naming the binary as {bin}', () => {
    expect(
      ormCommandFamily.redirects.map(({ from, flag, replacement }) => ({
        from,
        flag,
        replacement,
      })),
    ).toEqual([
      {
        from: 'migration apply',
        flag: undefined,
        replacement: ['{bin} db migrate --to <contract> --db <url> --config <path>'],
      },
      { from: 'db migrate', flag: 'show', replacement: ['{bin} db migrate --dry-run'] },
      { from: 'migration status', flag: 'graph', replacement: ['{bin} migration graph'] },
      {
        from: 'migration status',
        flag: 'all',
        replacement: ['{bin} migration log --db <url>'],
      },
      {
        from: 'migration status',
        flag: 'limit',
        replacement: ['{bin} migration log --db <url>'],
      },
      {
        from: 'migration status',
        flag: 'ref',
        replacement: ['{bin} migration status --to <contract>'],
      },
      {
        from: 'db migrate',
        flag: 'from',
        replacement: ['{bin} db migrate --dry-run [--to <contract>] --db <url>'],
      },
      {
        from: 'migration status',
        flag: 'from',
        replacement: ['{bin} migration status [--to <contract>] --db <url>'],
      },
      {
        from: 'migrate dev',
        flag: undefined,
        replacement: [
          '{bin} contract emit',
          '{bin} migration status',
          '{bin} db migrate --db <url> --config <path>',
        ],
      },
      {
        from: 'migrate deploy',
        flag: undefined,
        replacement: ['{bin} db migrate --db <url> --config <path>'],
      },
      { from: 'migrate status', flag: undefined, replacement: ['{bin} migration status'] },
      { from: 'migrate diff', flag: undefined, replacement: ['{bin} db update --dry-run'] },
      {
        from: 'migrate reset',
        flag: undefined,
        replacement: ['{bin} db update --db <url> --config <path>'],
      },
      {
        from: 'migrate resolve',
        flag: undefined,
        replacement: ['{bin} db sign <migration> --db <url> --config <path>'],
      },
      { from: 'generate', flag: undefined, replacement: ['{bin} contract emit'] },
      { from: 'validate', flag: undefined, replacement: [] },
      { from: 'format', flag: undefined, replacement: ['{bin} contract format'] },
      { from: 'db pull', flag: undefined, replacement: ['{bin} contract infer'] },
      {
        from: 'db push',
        flag: undefined,
        replacement: ['{bin} db update --db <url> --config <path>'],
      },
      { from: 'db seed', flag: undefined, replacement: [] },
      { from: 'db execute', flag: undefined, replacement: [] },
    ]);
  });
});

describe('createOrmCli', () => {
  it("mounts the family's own command instances, so the engine gives every family command's errors a docs link", () => {
    const notTheFamilys = Object.entries(ormCommandFamily.commands)
      .filter(([path, command]) => BIN_COMMANDS[path] !== command)
      .map(([path]) => path);

    expect(notTheFamilys).toEqual([]);
  });

  it('constructs without a collision, unknown group or reserved-flag violation', () => {
    expect(() => createOrmCli()).not.toThrow();
  });
});

describe("the engine's telemetry command group", () => {
  it('mounts the three consent commands and their group, mirroring the unified bin', () => {
    expect(Object.keys(BIN_COMMANDS)).toEqual(
      expect.arrayContaining(['telemetry status', 'telemetry enable', 'telemetry disable']),
    );
    expect(BIN_GROUPS).toMatchObject({
      telemetry: { brief: expect.stringContaining('telemetry') },
    });
  });

  it('settles telemetry status as data through the mounted tree', async () => {
    const xdgDir = createTestProjectDir('telemetry-xdg');

    const run = await harness(recordingLoader().loadConfig).run(['telemetry', 'status', '--json'], {
      env: { XDG_CONFIG_HOME: xdgDir },
    });

    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toEqual({
      enabled: true,
      reason: 'default-on',
      configPath: join(xdgDir, 'prisma', 'config.json'),
      installationIdStored: false,
    });
  });
});

const DOCS_URL = 'https://www.prisma.io/docs/cli';

const PRISMA_7_PLAIN =
  /\. To keep using Prisma 7, install its CLI with `npm install --save-dev @prisma\/prisma7@7` and run `prisma7 [^`]+`\.$/;

const DOCS = { kind: 'open-url', label: 'Read the docs', url: DOCS_URL };

function replacement(command: string) {
  return { kind: 'run-command', label: 'Use the replacement', command };
}

function step(index: number, command: string) {
  return { kind: 'run-command', label: `Step ${index}`, command };
}

function help(path: string) {
  return { kind: 'run-command', label: 'Read its help', command: `prisma-test ${path} --help` };
}

describe('a retired invocation', () => {
  it('is answered with its replacement rather than a spelling suggestion', async () => {
    const loader = recordingLoader();

    const run = await harness(loader.loadConfig).run(['migration', 'apply', '--json']);

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: {
        code: 'CLI.COMMAND_MOVED',
        summary: '`migration apply` has been replaced',
        why: 'Applying a migration is a move to a target contract, not a verb of its own. In `db migrate`, leave out `--db` to use the connection in the config file, and `--config` to use the prisma.config.ts that the CLI finds. With `--db`, it leaves the `db` ref, where a `migration plan` without `--from` starts, as it is.',
        nextActions: [
          {
            kind: 'run-command',
            label: 'Use the replacement',
            command: 'prisma-test db migrate --to <contract> --db <url> --config <path>',
          },
        ],
      },
    });
    expect(JSON.stringify(run.json)).not.toContain('Did you mean');
  });

  it.each([
    {
      path: 'migrate dev',
      why: "Prisma 8 emits the contract, plans the migration and applies it in separate steps: run `contract emit`, then `migration status`, which prints the `migration plan` that plans it from where the database is, and run that plan, fill in any placeholders it leaves and run the `node` command it prints (for `--create-only`, stop here), then `db migrate`. When migrations on disk already lead to the new contract, `migration status` prints no plan, and `db migrate` applies them. For a database that is not empty and that Prisma 8 has not signed, `migration status` also says how to adopt it with `db sign`, which comes before `db migrate`. In `db migrate`, leave out `--db` to use the connection in the config file, and `--config` to use the prisma.config.ts that the CLI finds. With `--db`, it leaves the `db` ref, where a `migration plan` without `--from` starts, as it is. While Prisma 7 still owns this project's migrations, install its CLI with `npm install --save-dev @prisma/prisma7@7` and run `prisma7 migrate dev` instead.",
      nextActions: [
        step(1, 'prisma-test contract emit'),
        step(2, 'prisma-test migration status'),
        step(3, 'prisma-test db migrate --db <url> --config <path>'),
        help('contract emit'),
      ],
    },
    {
      path: 'migrate deploy',
      why: "`db migrate` applies the planned migrations. In `db migrate`, leave out `--db` to use the connection in the config file, and `--config` to use the prisma.config.ts that the CLI finds. With `--db`, it leaves the `db` ref, where a `migration plan` without `--from` starts, as it is. While Prisma 7 still owns this project's migrations, install its CLI with `npm install --save-dev @prisma/prisma7@7` and run `prisma7 migrate deploy` instead.",
      nextActions: [
        replacement('prisma-test db migrate --db <url> --config <path>'),
        help('db migrate'),
      ],
    },
    {
      path: 'migrate status',
      why: "`migration status` reports which planned migrations the database has applied. While Prisma 7 still owns this project's migrations, install its CLI with `npm install --save-dev @prisma/prisma7@7` and run `prisma7 migrate status` instead.",
      nextActions: [replacement('prisma-test migration status'), help('migration status')],
    },
    {
      path: 'migrate diff',
      why: '`db update --dry-run` prints the changes between the contract and a live database without applying them; to write the changes between two contracts as a migration package use `migration plan`, and to report drift use `db verify`. To keep using Prisma 7, install its CLI with `npm install --save-dev @prisma/prisma7@7` and run `prisma7 migrate diff --from-config-datasource --to-schema <path>`.',
      nextActions: [replacement('prisma-test db update --dry-run'), help('db update')],
    },
    {
      path: 'migrate reset',
      why: "Prisma 8 has no reset: `db update` moves the database to the contract without a reset, and asks before losing data unless the database permits it, on a database whose migration history does not need to be kept; a database that changes only through migrations is moved with `db migrate`. In `db update`, leave out `--db` to use the connection in the config file, and `--config` to use the prisma.config.ts that the CLI finds. With `--db`, it leaves the `db` ref, where a `migration plan` without `--from` starts, as it is. While Prisma 7 still owns this project's migrations, install its CLI with `npm install --save-dev @prisma/prisma7@7` and run `prisma7 migrate reset` instead.",
      nextActions: [
        replacement('prisma-test db update --db <url> --config <path>'),
        help('db update'),
      ],
    },
    {
      path: 'migrate resolve',
      why: "`db sign <migration>` checks that the database already has that migration's schema and moves the database's contract signature to that migration's contract, so `db migrate` continues after it; `migration status` does not list the migration as applied. Use it where you would run `migrate resolve --applied` after applying a migration's changes by hand. In `db sign`, leave out `--db` to use the connection in the config file, and `--config` to use the prisma.config.ts that the CLI finds. With or without `--db`, it also moves the `db` ref, where a `migration plan` without `--from` starts, to that contract; for a database other than your development database, add `--no-advance-ref`. While Prisma 7 still owns this project's migrations, install its CLI with `npm install --save-dev @prisma/prisma7@7` and run `prisma7 migrate resolve --applied <migration>` instead.",
      nextActions: [
        replacement('prisma-test db sign <migration> --db <url> --config <path>'),
        help('db sign'),
      ],
    },
    {
      path: 'generate',
      why: expect.stringMatching(PRISMA_7_PLAIN),
      nextActions: [replacement('prisma-test contract emit'), help('contract emit')],
    },
    { path: 'validate', why: expect.stringMatching(PRISMA_7_PLAIN), nextActions: [DOCS] },
    {
      path: 'format',
      why: expect.stringMatching(PRISMA_7_PLAIN),
      nextActions: [replacement('prisma-test contract format'), help('contract format')],
    },
    {
      path: 'db pull',
      why: expect.stringMatching(PRISMA_7_PLAIN),
      nextActions: [replacement('prisma-test contract infer'), help('contract infer')],
    },
    {
      path: 'db push',
      why: expect.stringContaining(
        'In `db update`, leave out `--db` to use the connection in the config file, and `--config` to use the prisma.config.ts that the CLI finds. With `--db`, it leaves the `db` ref, where a `migration plan` without `--from` starts, as it is. To keep using Prisma 7,',
      ),
      nextActions: [
        replacement('prisma-test db update --db <url> --config <path>'),
        help('db update'),
      ],
    },
    { path: 'db seed', why: expect.stringMatching(PRISMA_7_PLAIN), nextActions: [DOCS] },
    { path: 'db execute', why: expect.stringMatching(PRISMA_7_PLAIN), nextActions: [DOCS] },
  ])(
    'answers Prisma 7 $path with CLI.V7_COMMAND and what to run instead',
    async ({ path, why, nextActions }) => {
      const run = await harness(recordingLoader().loadConfig).run([...path.split(' '), '--json']);

      expect(run.exitCode).toBe(2);
      const result = run.envelope;
      expect(result).toMatchObject({
        ok: false,
        error: {
          code: 'CLI.V7_COMMAND',
          summary: `\`prisma-test ${path}\` is a Prisma 7 command and is not available in Prisma 8`,
          why,
        },
      });
      expect(result !== undefined && !result.ok && result.error.nextActions).toEqual(nextActions);
      expect(result?.nextActions).toEqual(nextActions);
    },
  );

  it('ends every Prisma 7 reason with a Prisma 7 command line that runs once its placeholders are filled in, never through npx', () => {
    const invocations = Object.fromEntries(
      ormCommandFamily.redirects
        .filter(({ code }) => code === 'CLI.V7_COMMAND')
        .map(({ from, reason }) => [
          from,
          reason?.match(/run `(prisma7 [^`]+)`( instead)?\.$/)?.[1],
        ]),
    );

    expect(invocations).toEqual({
      'migrate dev': 'prisma7 migrate dev',
      'migrate deploy': 'prisma7 migrate deploy',
      'migrate status': 'prisma7 migrate status',
      'migrate diff': 'prisma7 migrate diff --from-config-datasource --to-schema <path>',
      'migrate reset': 'prisma7 migrate reset',
      'migrate resolve': 'prisma7 migrate resolve --applied <migration>',
      generate: 'prisma7 generate',
      validate: 'prisma7 validate',
      format: 'prisma7 format',
      'db pull': 'prisma7 db pull',
      'db push': 'prisma7 db push',
      'db seed': 'prisma7 db seed',
      'db execute': 'prisma7 db execute --file <path>',
    });
    for (const redirect of ormCommandFamily.redirects) {
      expect(redirect.reason).not.toContain('npx');
    }
  });

  it('answers db migrate --show with db migrate --dry-run, at exit 2', async () => {
    const loader = recordingLoader();

    const run = await harness(loader.loadConfig).run(['db', 'migrate', '--show', '--json']);

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: { code: 'CLI.COMMAND_MOVED' },
      nextActions: [
        {
          kind: 'run-command',
          label: 'Use the replacement',
          command: 'prisma-test db migrate --dry-run',
        },
      ],
    });
  });

  it('answers a retired status flag with the command that replaced it', async () => {
    const loader = recordingLoader();

    const run = await harness(loader.loadConfig).run(['migration', 'status', '--graph', '--json']);

    expect(run.exitCode).not.toBe(0);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: { code: 'CLI.COMMAND_MOVED' },
      nextActions: [
        {
          kind: 'run-command',
          label: 'Use the replacement',
          command: 'prisma-test migration graph',
        },
      ],
    });
  });

  it.each([
    {
      argv: ['db', 'migrate', '--dry-run', '--from', 'production'],
      commands: ['prisma-test db migrate --dry-run [--to <contract>] --db <url>'],
    },
    {
      argv: ['migration', 'status', '--from', '@empty'],
      commands: ['prisma-test migration status [--to <contract>] --db <url>'],
    },
  ])(
    'answers $argv with commands that read the database, and never runs it',
    async ({ argv, commands }) => {
      const loader = recordingLoader();

      const run = await harness(loader.loadConfig).run([...argv, '--json']);

      expect(run.exitCode).toBe(2);
      expect(loader.asked).toEqual([]);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: { code: 'CLI.COMMAND_MOVED', why: expect.stringContaining('reads') },
      });
      expect(
        run.envelope?.nextActions.map((action) =>
          action.kind === 'run-command' ? action.command : undefined,
        ),
      ).toEqual(commands);
    },
  );
});

/**
 * A host process whose working directory has been unlinked: `process.cwd()`
 * throws ENOENT, which is the shape of every startup failure that happens
 * before the engine has a run to settle.
 */
function processWithUnreadableCwd(stderr: string[]): HostProcess {
  return {
    argv: ['node', 'prisma', 'migration', 'list'],
    env: {},
    version: process.version,
    versions: process.versions,
    platform: process.platform,
    arch: process.arch,
    cwd: () => {
      throw new Error('ENOENT: uv_cwd');
    },
    stdout: { write: () => true },
    stderr: { write: (text: string) => stderr.push(text) },
    stdin: { [Symbol.asyncIterator]: () => [][Symbol.iterator]() as never },
    on: () => undefined,
    off: () => undefined,
    exit: () => {
      throw new Error('exit must not be called');
    },
  };
}

function processWithOutputStreams(
  stdout: HostProcess['stdout'] & { readonly fd?: number },
  stderr: HostProcess['stderr'] & { readonly fd?: number },
): HostProcess {
  return {
    argv: ['node', 'prisma'],
    env: {},
    version: process.version,
    versions: process.versions,
    platform: process.platform,
    arch: process.arch,
    cwd: () => '/',
    stdout,
    stderr,
    stdin: { [Symbol.asyncIterator]: () => [][Symbol.iterator]() as never },
    on: () => undefined,
    off: () => undefined,
    exit: () => {
      throw new Error('exit must not be called');
    },
  };
}

describe('runtimeFromProcess', () => {
  it('reports that stdout and stderr share a device when their fds name the same file', () => {
    const dir = createTestProjectDir('orm-share-device-same');
    const first = openSync(join(dir, 'screen.log'), 'w');
    const second = openSync(join(dir, 'screen.log'), 'w');
    try {
      const runtime = runtimeFromProcess(
        processWithOutputStreams(
          { write: () => true, fd: first },
          { write: () => true, fd: second },
        ),
      );
      expect(runtime.outputStreamsShareDevice).toBe(true);
    } finally {
      closeSync(first);
      closeSync(second);
    }
  });

  it('reports separate devices when the fds name different files', () => {
    const dir = createTestProjectDir('orm-share-device-split');
    const out = openSync(join(dir, 'out.log'), 'w');
    const err = openSync(join(dir, 'err.log'), 'w');
    try {
      const runtime = runtimeFromProcess(
        processWithOutputStreams({ write: () => true, fd: out }, { write: () => true, fd: err }),
      );
      expect(runtime.outputStreamsShareDevice).toBe(false);
    } finally {
      closeSync(out);
      closeSync(err);
    }
  });

  it('leaves the answer absent when a stream exposes no fd', () => {
    const runtime = runtimeFromProcess(
      processWithOutputStreams({ write: () => true }, { write: () => true }),
    );
    expect(runtime.outputStreamsShareDevice).toBeUndefined();
  });

  it('leaves the answer absent when an fd cannot be stat-ed', () => {
    const runtime = runtimeFromProcess(
      processWithOutputStreams({ write: () => true, fd: -1 }, { write: () => true, fd: -1 }),
    );
    expect(runtime.outputStreamsShareDevice).toBeUndefined();
  });
});

describe('runOrmCli', () => {
  it('reports a startup failure as a structured line instead of a raw stack trace', async () => {
    const stderr: string[] = [];

    const code = await runOrmCli(processWithUnreadableCwd(stderr));

    expect(code).toBe(1);
    expect(stderr.join('')).toContain('[CLI.UNEXPECTED]');
    expect(stderr.join('')).toContain('ENOENT: uv_cwd');
  });
});
