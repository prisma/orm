import { CliStructuredError } from '@internal/errors/control';
import type { Envelope, ErroredEnvelope, LoadedConfig, MountedTree } from '@prisma/cli-engine';
import { createTestCli } from '@prisma/cli-engine/testing';
import { join } from 'pathe';
import stripAnsi from 'strip-ansi';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContractEmitResult } from '../../src/control-api/types';
import { BIN_GROUPS } from '../../src/orm/cli';
import type { ContractEmitCommandDeps } from '../../src/orm/contract/emit';
import { createContractEmitCommand } from '../../src/orm/contract/emit';
import { createOrmTestCli } from '../helpers/orm-test-cli';
import { resultMatchingOutputSchema } from '../helpers/output-schema';

/**
 * The command is mounted from the factory with the operation injected, so no
 * module mocking is involved and the double is scoped to this file.
 */
const executeContractEmit = vi.fn<ContractEmitCommandDeps['executeContractEmit']>();

const commands: MountedTree = {
  'contract emit': createContractEmitCommand({ executeContractEmit }),
};
const groups = BIN_GROUPS;

const PROJECT_DIR = '/workspace/app';
const OUTPUT_DIR = join(PROJECT_DIR, 'generated');

function emitResult(overrides: Record<string, unknown> = {}): ContractEmitResult {
  return {
    storageHash: 'storage-hash',
    executionHash: 'execution-hash',
    profileHash: 'profile-hash',
    files: {
      json: join(OUTPUT_DIR, 'contract.json'),
      dts: join(OUTPUT_DIR, 'contract.d.ts'),
    },
    pinnedFiles: [],
    ...overrides,
  } as ContractEmitResult;
}

beforeEach(() => {
  executeContractEmit.mockReset().mockResolvedValue(emitResult());
});

/**
 * The config the loader hands back, with `contract.output` absolute as the
 * ORM's loader leaves it after resolving against the config file's directory.
 */
function ormConfig(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    family: {
      kind: 'family',
      id: 'sql',
      familyId: 'sql',
      version: '1.0.0',
      emission: {},
      create: () => ({}),
    },
    target: {
      kind: 'target',
      id: 'postgres',
      familyId: 'sql',
      targetId: 'postgres',
      version: '1.0.0',
      create: () => ({}),
    },
    adapter: {
      kind: 'adapter',
      id: 'pg',
      familyId: 'sql',
      targetId: 'postgres',
      version: '1.0.0',
      create: () => ({}),
    },
    contract: {
      source: { format: 'typescript', inputs: [], load: () => ({ ok: true, value: {} }) },
      output: join(OUTPUT_DIR, 'contract.json'),
    },
    ...overrides,
  };
}

function harness(config: Record<string, unknown> = ormConfig()) {
  return createOrmTestCli({ commands, groups, orm: config });
}

function erroredEnvelope(run: { readonly envelope: Envelope | undefined }): ErroredEnvelope {
  const terminal = run.envelope;
  if (terminal === undefined || terminal.ok) {
    throw new Error('the run did not settle as an errored envelope');
  }
  return terminal;
}

/** A loader that records every call, so a second config load is visible. */
function countingLoader(config: Record<string, unknown> = ormConfig()): {
  readonly calls: string[];
  readonly loadConfig: (configPath?: string) => Promise<LoadedConfig>;
} {
  const calls: string[] = [];
  return {
    calls,
    loadConfig: (configPath) => {
      calls.push(configPath ?? '(none)');
      return Promise.resolve({
        files: [{ path: join(PROJECT_DIR, 'prisma.config.ts'), sections: { orm: config } }],
        diagnostics: [],
      });
    },
  };
}

describe('contract emit', () => {
  it('settles as a completed envelope carrying the hashes and the files, in a result its published schema describes', async () => {
    const run = await harness().run(['contract', 'emit', '--json'], { cwd: PROJECT_DIR });

    expect(run.exitCode).toBe(0);
    expect(run.envelope).toMatchObject({ ok: true, exitCode: 0 });
    expect(resultMatchingOutputSchema('contract emit', run.envelope)).toEqual({
      storageHash: 'storage-hash',
      executionHash: 'execution-hash',
      profileHash: 'profile-hash',
      files: {
        json: join(OUTPUT_DIR, 'contract.json'),
        dts: join(OUTPUT_DIR, 'contract.d.ts'),
      },
      pinnedFiles: [],
    });
  });

  it('hands the operation the config the engine already loaded', async () => {
    const config = ormConfig();

    await harness(config).run(['contract', 'emit', '--json'], { cwd: PROJECT_DIR });

    expect(executeContractEmit).toHaveBeenCalledTimes(1);
    expect(executeContractEmit.mock.calls[0]?.[0]).toMatchObject({
      config,
      cwd: PROJECT_DIR,
    });
  });

  it('asks the operation to give the snapshot of this contract the emitted profile', async () => {
    await harness().run(['contract', 'emit', '--json'], { cwd: PROJECT_DIR });

    expect(executeContractEmit.mock.calls[0]?.[0]).toMatchObject({ updateSnapshotProfile: true });
  });

  it('resolves relative config paths against the --config file, not the working directory', async () => {
    const configDir = join(PROJECT_DIR, 'sub');
    const config = ormConfig({
      contract: {
        source: {
          format: 'psl',
          inputs: ['./contract.prisma'],
          load: () => ({ ok: true, value: {} }),
        },
        output: './generated/contract.json',
      },
    });
    const loadConfig = (configPath?: string) =>
      Promise.resolve({
        files: [
          { path: join(PROJECT_DIR, configPath ?? 'prisma.config.ts'), sections: { orm: config } },
        ],
        diagnostics: [],
      });

    const run = await createTestCli({ commands, groups, loadConfig }).run(
      ['contract', 'emit', '--json', '--config', 'sub/prisma.config.ts'],
      { cwd: PROJECT_DIR },
    );

    expect(run.exitCode).toBe(0);
    expect(executeContractEmit.mock.calls[0]?.[0]).toMatchObject({
      config: {
        contract: {
          source: { inputs: [join(configDir, 'contract.prisma')] },
          output: join(configDir, 'generated', 'contract.json'),
        },
        baseDir: configDir,
      },
      cwd: PROJECT_DIR,
    });
  });

  it('loads the config exactly once for a run', async () => {
    const loader = countingLoader();

    const run = await createTestCli({ commands, groups, loadConfig: loader.loadConfig }).run(
      ['contract', 'emit', '--json'],
      { cwd: PROJECT_DIR },
    );

    expect(run.exitCode).toBe(0);
    expect(loader.calls).toEqual(['(none)']);
  });

  it('anchors the emitted artifacts on the config file rather than the process directory', async () => {
    await harness().run(['contract', 'emit', '--json'], { cwd: '/somewhere/else' });

    const call = executeContractEmit.mock.calls[0]?.[0];
    expect(call?.outputPath).toBeUndefined();
    expect(process.cwd()).not.toBe(PROJECT_DIR);
  });

  it('resolves a relative --output-path against the invocation directory', async () => {
    await harness().run(['contract', 'emit', '--output-path', 'custom/dir', '--json'], {
      cwd: PROJECT_DIR,
    });

    expect(executeContractEmit.mock.calls[0]?.[0]).toMatchObject({
      outputPath: join(PROJECT_DIR, 'custom/dir'),
    });
  });

  it('passes an absolute --output-path verbatim', async () => {
    await harness().run(['contract', 'emit', '--output-path', '/tmp/abs-out', '--json'], {
      cwd: PROJECT_DIR,
    });

    expect(executeContractEmit.mock.calls[0]?.[0]).toMatchObject({
      outputPath: '/tmp/abs-out',
    });
  });

  it('writes the emitted paths, relative to the working directory, to stdout and the prose to stderr', async () => {
    const run = await harness().run(['contract', 'emit'], { cwd: PROJECT_DIR });

    expect(run.stdout).toBe('generated/contract.json\ngenerated/contract.d.ts\n');
  });

  it('escapes a newline and a tab in an emitted path, so each path stays one line', async () => {
    executeContractEmit.mockResolvedValue(
      emitResult({
        files: {
          json: join(OUTPUT_DIR, 'odd\nname.json'),
          dts: join(OUTPUT_DIR, 'tab\there.d.ts'),
        },
      }),
    );

    const run = await harness().run(['contract', 'emit'], { cwd: PROJECT_DIR });

    expect(run.stdout).toBe('generated/odd\\nname.json\ngenerated/tab\\there.d.ts\n');
  });

  it('ships the header, the outcome and the hashes as blocks', async () => {
    const run = await harness().run(['contract', 'emit'], {
      cwd: PROJECT_DIR,
      isTty: { stdout: true },
    });

    expect(run.presented?.presentation.human).toEqual([
      {
        kind: 'fields',
        rail: true,
        rows: [
          { label: 'contract', value: 'generated/contract.json' },
          { label: 'types', value: 'generated/contract.d.ts' },
        ],
      },
      { kind: 'summary', status: 'ok', text: 'Emitted contract.json and contract.d.ts' },
      {
        kind: 'fields',
        rows: [
          { label: 'storageHash', value: [{ text: 'storage-hash', tone: 'identifier' }] },
          { label: 'executionHash', value: [{ text: 'execution-hash', tone: 'identifier' }] },
          { label: 'profileHash', value: [{ text: 'profile-hash', tone: 'identifier' }] },
        ],
      },
    ]);
  });

  it('renders the blocks to stderr with the hashes lined up', async () => {
    const run = await harness().run(['contract', 'emit'], {
      cwd: PROJECT_DIR,
      isTty: { stdout: true, stderr: true },
      columns: { stderr: 100 },
    });
    const rendered = stripAnsi(run.stderr).split('\n');
    const storage = rendered.find((line) => line.includes('storage-hash'));
    const profile = rendered.find((line) => line.includes('profile-hash'));

    expect(stripAnsi(run.stderr)).toContain('generated/contract.json');
    expect(stripAnsi(run.stderr)).toContain('Emitted contract.json and contract.d.ts');
    expect(storage).toBeDefined();
    expect(profile).toBeDefined();
    expect(storage?.indexOf('storage-hash')).toBe(profile?.indexOf('profile-hash'));
  });

  describe('a pack space it writes under migrations/', () => {
    const pinnedFiles = [
      {
        spaceId: 'pgvector',
        path: join(PROJECT_DIR, 'migrations', 'pgvector', 'refs', 'head.json'),
      },
      {
        spaceId: 'pgvector',
        path: join(PROJECT_DIR, 'migrations', 'pgvector', '20261029T0000_declare_vector'),
      },
    ];

    beforeEach(() => {
      executeContractEmit.mockResolvedValue(emitResult({ pinnedFiles }));
    });

    it('lists each written path after the hashes', async () => {
      const run = await harness().run(['contract', 'emit'], {
        cwd: PROJECT_DIR,
        isTty: { stdout: true },
      });

      expect(run.presented?.presentation.human.at(-1)).toEqual({
        kind: 'fields',
        rows: [
          { label: 'space pgvector', value: 'migrations/pgvector/refs/head.json' },
          {
            label: 'space pgvector',
            value: 'migrations/pgvector/20261029T0000_declare_vector',
          },
        ],
      });
    });

    it('writes each written path to stdout after the contract files', async () => {
      const run = await harness().run(['contract', 'emit'], { cwd: PROJECT_DIR });

      expect(run.stdout).toBe(
        [
          'generated/contract.json',
          'generated/contract.d.ts',
          'migrations/pgvector/refs/head.json',
          'migrations/pgvector/20261029T0000_declare_vector',
          '',
        ].join('\n'),
      );
    });

    it('carries the written paths in the JSON document', async () => {
      const run = await harness().run(['contract', 'emit', '--json'], { cwd: PROJECT_DIR });

      expect(run.presented?.data).toMatchObject({ pinnedFiles });
    });
  });

  describe('a snapshot it gives the emitted profile', () => {
    const rewrittenSnapshot = {
      dir: join(PROJECT_DIR, 'migrations', 'snapshots', 'c'.repeat(64)),
      previousProfileHash: 'stale-profile-hash',
      profileHash: 'profile-hash',
    };

    beforeEach(() => {
      executeContractEmit.mockResolvedValue(emitResult({ rewrittenSnapshot }));
    });

    it('says so after the hashes, naming the snapshot and its old profile hash', async () => {
      const run = await harness().run(['contract', 'emit'], {
        cwd: PROJECT_DIR,
        isTty: { stdout: true },
      });

      expect(run.presented?.presentation.human.slice(-2)).toEqual([
        {
          kind: 'summary',
          status: 'ok',
          text: 'Updated the required capabilities and profile hash in the snapshot of this contract. Commit it: db migrate --to <ref> signs databases with it.',
        },
        {
          kind: 'fields',
          rows: [
            { label: 'snapshot', value: `migrations/snapshots/${'c'.repeat(64)}` },
            {
              label: 'old profileHash',
              value: [{ text: 'stale-profile-hash', tone: 'identifier' }],
            },
          ],
        },
      ]);
    });

    it('writes its path to stdout after the contract files', async () => {
      const run = await harness().run(['contract', 'emit'], { cwd: PROJECT_DIR });

      expect(run.stdout).toBe(
        [
          'generated/contract.json',
          'generated/contract.d.ts',
          `migrations/snapshots/${'c'.repeat(64)}`,
          '',
        ].join('\n'),
      );
    });

    it('carries it in the JSON document', async () => {
      const run = await harness().run(['contract', 'emit', '--json'], { cwd: PROJECT_DIR });

      expect(run.presented?.data).toMatchObject({ rewrittenSnapshot });
    });
  });

  describe('a snapshot it could not give the emitted profile', () => {
    const reason =
      'It fails validation: execution.mutations.defaults[0].ref.table must be removed.';
    const dir = join(PROJECT_DIR, 'migrations', 'snapshots', 'c'.repeat(64));
    const snapshotLeftAlone = {
      dir,
      kind: 'fails-validation',
      reason,
      refusedByReaders: true,
    } as const;
    const snapshot = `migrations/snapshots/${'c'.repeat(64)}`;
    const REFUSED = 'Commands that read the snapshot, such as db migrate --to <ref>, refuse it.';
    const SIGNED_WITH_ITS_PROFILE =
      'Commands that read the snapshot, such as db migrate --to <ref>, read it as it is and sign new databases with its profile, not the emitted one.';
    const BRING_UP_TO_DATE =
      "Bring the snapshot to this release's form, with the upgrade guide's steps for the release it was written by, or restore it from version control, then run contract emit again.";
    const RESTORE = 'Restore the snapshot from version control, then run contract emit again.';
    const warning = {
      code: 'MIGRATION.CONTRACT_SNAPSHOT_PROFILE_NOT_UPDATED',
      severity: 'warn',
      summary: `contract emit did not give the snapshot ${snapshot} the emitted required capabilities and profile hash`,
      why: `${reason} ${REFUSED}`,
      nextActions: [{ kind: 'user-choice', label: BRING_UP_TO_DATE }],
      meta: { snapshot, kind: 'fails-validation', reason },
    };

    beforeEach(() => {
      executeContractEmit.mockResolvedValue(emitResult({ snapshotLeftAlone }));
    });

    async function warningFor(left: ContractEmitResult['snapshotLeftAlone']) {
      executeContractEmit.mockResolvedValue(emitResult({ snapshotLeftAlone: left }));
      const run = await harness().run(['contract', 'emit', '--json'], { cwd: PROJECT_DIR });
      const terminal = run.envelope;
      const diagnostic = terminal?.ok ? terminal.diagnostics[0] : undefined;
      return { why: diagnostic?.why, fix: diagnostic?.nextActions?.[0]?.label };
    }

    it('is a warning of the result in --json, and the command still succeeds', async () => {
      const run = await harness().run(['contract', 'emit', '--json'], { cwd: PROJECT_DIR });

      expect(run.exitCode).toBe(0);
      const terminal = run.envelope;
      expect(terminal).toMatchObject({
        ok: true,
        diagnostics: [warning],
      });
    });

    it('is printed to a person, naming the snapshot, the reason and what reading it does', async () => {
      const run = await harness().run(['contract', 'emit'], { cwd: PROJECT_DIR });

      expect(run.exitCode).toBe(0);
      const printed = stripAnsi(run.stderr).replace(/\s+/g, ' ');
      expect({
        snapshot: printed.includes(snapshot),
        reason: printed.includes(reason),
        refused: printed.includes(REFUSED),
      }).toEqual({ snapshot: true, reason: true, refused: true });
    });

    it.each([
      ['unreadable', 'It cannot be read: Unexpected end of JSON input.', RESTORE],
      [
        'content-mismatch',
        'Its content fails the hash check: it recomputes to another hash.',
        RESTORE,
      ],
    ] as const)(
      'says commands refuse a snapshot that is %s, and to restore it',
      async (kind, why, fix) => {
        expect(await warningFor({ dir, kind, reason: why, refusedByReaders: true })).toEqual({
          why: `${why} ${REFUSED}`,
          fix,
        });
      },
    );

    it.each([
      [
        'other-target',
        'It is a contract for the target "sqlite", and the emitted contract is for "postgres".',
        RESTORE,
      ],
      [
        'no-profile',
        'It has no list of required capabilities or no profile hash: requiredCapabilities must be an array.',
        BRING_UP_TO_DATE,
      ],
    ] as const)(
      'says what commands do with a snapshot of kind %s, by whether they refuse it',
      async (kind, why, fix) => {
        expect(await warningFor({ dir, kind, reason: why, refusedByReaders: false })).toEqual({
          why: `${why} ${SIGNED_WITH_ITS_PROFILE}`,
          fix,
        });
        expect(await warningFor({ dir, kind, reason: why, refusedByReaders: true })).toEqual({
          why: `${why} ${REFUSED}`,
          fix,
        });
      },
    );
  });

  it('omits the execution hash the emitter did not produce', async () => {
    executeContractEmit.mockResolvedValue(emitResult({ executionHash: undefined }));

    const run = await harness().run(['contract', 'emit', '--json'], { cwd: PROJECT_DIR });

    expect(run.presented?.data).not.toHaveProperty('executionHash');
  });

  it('reports the operation spans as engine steps', async () => {
    executeContractEmit.mockImplementation((options) => {
      options.onProgress?.({
        action: 'emit',
        kind: 'spanStart',
        spanId: 'resolveSource',
        label: 'Resolving contract source...',
      });
      options.onProgress?.({
        action: 'emit',
        kind: 'spanEnd',
        spanId: 'resolveSource',
        outcome: 'ok',
      });
      return Promise.resolve(emitResult());
    });

    const run = await harness().run(['contract', 'emit', '--json'], { cwd: PROJECT_DIR });

    expect(run.events).toEqual([
      { kind: 'step-started', step: 'Resolving contract source...', id: 'resolveSource' },
      {
        kind: 'step-finished',
        step: 'Resolving contract source...',
        id: 'resolveSource',
        outcome: 'ok',
      },
      {
        kind: 'message',
        severity: 'verbose',
        text: expect.stringMatching(/^Total time: \d+ms$/),
      },
    ]);
  });

  it('reports the type packages contract.d.ts needs and that are not installed as a warn diagnostic', async () => {
    executeContractEmit.mockResolvedValue(
      emitResult({
        validationWarning: [
          'contract.d.ts imports types from packages that are not installed:',
          '  - @prisma/orm-postgres',
          '',
          'Install them with your package manager:',
          '  @prisma/orm-postgres',
        ].join('\n'),
      }),
    );

    const run = await harness().run(['contract', 'emit', '--json'], { cwd: PROJECT_DIR });

    expect(run.exitCode).toBe(0);
    expect(run.envelope?.diagnostics).toMatchObject([
      {
        code: 'CONTRACT.TYPE_PACKAGES_MISSING',
        severity: 'warn',
        meta: { packages: ['@prisma/orm-postgres'] },
      },
    ]);
  });

  describe('contract source warnings', () => {
    const span = {
      start: { offset: 30, line: 3, column: 9 },
      end: { offset: 33, line: 3, column: 12 },
    };
    const warning = (sourceId: string) => ({
      code: 'PSL_DEPRECATED_SCALAR_NAME',
      message: 'Scalar type "Int" is deprecated and will be removed; use "Int32".',
      sourceId,
      span,
      severity: 'warning',
    });
    const diagnostic = {
      code: 'CONTRACT.SOURCE_DIAGNOSTIC',
      severity: 'warn',
      summary:
        'prisma/schema.prisma:3:9 PSL_DEPRECATED_SCALAR_NAME: Scalar type "Int" is deprecated and will be removed; use "Int32".',
      nextActions: [],
      where: { path: 'prisma/schema.prisma', line: 3 },
      meta: { code: 'PSL_DEPRECATED_SCALAR_NAME', span },
    };

    it('are diagnostics of the result, with code, file, line and column', async () => {
      executeContractEmit.mockResolvedValue(
        emitResult({ sourceWarnings: [warning('prisma/schema.prisma')] }),
      );

      const run = await harness().run(['contract', 'emit', '--json'], { cwd: PROJECT_DIR });

      expect(run.exitCode).toBe(0);
      const terminal = run.envelope;
      expect(terminal).toMatchObject({
        ok: true,
        diagnostics: [expect.objectContaining(diagnostic)],
      });
      expect(
        run.events.filter((event) => event.kind === 'message' && event.severity === 'warn'),
      ).toEqual([]);
    });

    it.each([false, true])(
      'are reported with the failure of a source that then refused, for json=%s',
      async (json) => {
        const refusal = {
          code: 'CONTRACT.SOURCE_DIAGNOSTIC' as const,
          severity: 'error' as const,
          summary:
            'prisma/schema.prisma:5:3 PSL_DUPLICATE_STORED_NAME: Field "Dog.label" is stored as "name"',
          nextActions: [],
          where: { path: 'prisma/schema.prisma', line: 5 },
          meta: { code: 'PSL_DUPLICATE_STORED_NAME' },
        };
        const warningFinding = {
          ...diagnostic,
          code: 'CONTRACT.SOURCE_DIAGNOSTIC' as const,
          severity: 'warn' as const,
          nextActions: [],
        };
        executeContractEmit.mockRejectedValue(
          new CliStructuredError(
            'CONTRACT.SOURCE_LOAD_FAILED',
            'Failed to resolve contract source',
            {
              why: 'Source interpretation failed',
              diagnostics: [refusal, warningFinding],
            },
          ),
        );

        const run = await harness().run(['contract', 'emit', ...(json ? ['--json'] : [])], {
          cwd: PROJECT_DIR,
          isTty: { stdout: true, stderr: true },
        });

        expect(run.exitCode).toBe(2);
        if (json) {
          expect(erroredEnvelope(run).diagnostics).toEqual([refusal, warningFinding]);
        } else {
          const stderr = stripAnsi(run.stderr);
          expect(stderr).toContain('PSL_DUPLICATE_STORED_NAME');
          expect(stderr).toContain('Scalar type "Int" is deprecated');
        }
      },
    );

    it('name a file under the working directory by its relative path', async () => {
      executeContractEmit.mockResolvedValue(
        emitResult({ sourceWarnings: [warning(`${PROJECT_DIR}/prisma/schema.prisma`)] }),
      );

      const run = await harness().run(['contract', 'emit', '--json'], { cwd: PROJECT_DIR });

      const terminal = run.envelope;
      expect(terminal).toMatchObject({
        diagnostics: [expect.objectContaining(diagnostic)],
      });
    });
  });

  it('keeps the dotted code of an error the operation raised', async () => {
    const { errorRuntime } = await import('@internal/errors/execution');
    executeContractEmit.mockRejectedValue(
      errorRuntime('CONTRACT.SOURCE_LOAD_FAILED', 'Failed to resolve contract source', {
        why: 'the provider threw',
        fix: 'Fix the contract source and re-run',
      }),
    );

    const run = await harness().run(['contract', 'emit', '--json'], { cwd: PROJECT_DIR });
    const terminal = run.envelope;
    const envelope = terminal;

    expect(run.exitCode).toBe(2);
    expect(envelope).toMatchObject({
      ok: false,
      error: { code: 'CONTRACT.SOURCE_LOAD_FAILED', why: 'the provider threw' },
    });
    expect(envelope?.nextActions).toEqual([
      { kind: 'user-choice', label: 'Fix the contract source and re-run' },
    ]);
  });

  it.each([false, true])('reports a source filename without a span for json=%s', async (json) => {
    const finding = {
      code: 'CONTRACT.SOURCE_DIAGNOSTIC' as const,
      severity: 'error' as const,
      summary: 'prisma/models.prisma PSL_PARSE_ERROR: Unexpected token',
      nextActions: [],
      where: { path: 'prisma/models.prisma' },
      meta: { code: 'PSL_PARSE_ERROR' },
    };
    executeContractEmit.mockRejectedValue(
      new CliStructuredError('CONTRACT.SOURCE_LOAD_FAILED', 'Failed to resolve contract source', {
        why: 'Provider parse failed',
        diagnostics: [finding],
      }),
    );

    const run = await harness().run(['contract', 'emit', ...(json ? ['--json'] : [])], {
      cwd: PROJECT_DIR,
      isTty: { stdout: true, stderr: true },
    });

    expect(run.exitCode).toBe(2);
    if (json) {
      expect(erroredEnvelope(run).diagnostics).toContainEqual(finding);
    } else {
      expect(stripAnsi(run.stderr)).toContain('prisma/models.prisma');
      expect(stripAnsi(run.stderr)).toContain('Unexpected token');
    }
  });

  /**
   * `defineOrmCommand` catches at the top of the handler. Without it the engine
   * settles the throw itself: it accepts prisma/prisma's `CliStructuredError`
   * on the name alone and emits the non-protocol `fix` field, and it settles
   * anything else as an engine bug at exit 1.
   */
  describe('the ORM error boundary', () => {
    it('turns a prisma/prisma structured error into a protocol envelope', async () => {
      executeContractEmit.mockRejectedValue(
        new CliStructuredError('CONTRACT.SOURCE_LOAD_FAILED', 'Failed to resolve contract source', {
          fix: 'Fix the contract source and re-run',
        }),
      );

      const run = await harness().run(['contract', 'emit', '--json'], { cwd: PROJECT_DIR });
      const envelope = erroredEnvelope(run);

      expect(run.exitCode).toBe(2);
      expect(envelope.error).toMatchObject({ code: 'CONTRACT.SOURCE_LOAD_FAILED' });
      expect(envelope.error).not.toHaveProperty('fix');
      expect(envelope.nextActions).toEqual([
        { kind: 'user-choice', label: 'Fix the contract source and re-run' },
      ]);
    });

    it('settles a bare throw as CLI.UNEXPECTED at exit 2, not an engine bug at exit 1', async () => {
      executeContractEmit.mockRejectedValue(new Error('the emitter crashed'));

      const run = await harness().run(['contract', 'emit', '--json'], { cwd: PROJECT_DIR });

      expect(run.exitCode).toBe(2);
      expect(erroredEnvelope(run).error).toMatchObject({
        code: 'CLI.UNEXPECTED',
        summary: 'the emitter crashed',
      });
    });
  });
});
