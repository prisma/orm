import { CliStructuredError } from '@internal/errors/control';
import { structuredError } from '@internal/utils/structured-error';
import { CliStructuredError as EngineStructuredError } from '@prisma/cli-engine/protocol';
import stripAnsi from 'strip-ansi';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizeError, toEngineDiagnostic } from '../../src/orm/normalize-error';
import { errorSpaceNotFound } from '../../src/utils/cli-errors';
import { runCommandAction } from '../../src/utils/next-actions';
import { removeOfflineProjects } from './fixtures/offline-project';
import {
  driverConfig,
  fakeDatabase,
  harness,
  projectWithOneMigration,
} from './fixtures/status-database';

describe('a command that fails with an error that has several next actions', () => {
  const run = async (args: readonly string[]) => {
    const project = await projectWithOneMigration();
    const database = fakeDatabase({
      readSignaturesError: structuredError('CONTRACT.EXAMPLE', 'It failed', {
        nextActions: [
          { kind: 'run-command', label: 'Sign the database', command: '{bin} db sign' },
          { kind: 'open-url', label: 'Read the guide', url: 'https://example.com/guide' },
          { kind: 'user-choice', label: 'Or restore the file, then run `{bin} db verify`' },
        ],
      }),
    });
    return harness(driverConfig(project, database)).run(['migration', 'status', ...args], {
      cwd: project.dir,
    });
  };

  afterEach(removeOfflineProjects);

  it('shows every label, command and URL', async () => {
    expect(stripAnsi((await run([])).stderr)).toContain(
      '→ Sign the database: prisma-test db sign\n→ Read the guide: https://example.com/guide\n→ Or restore the file, then run `prisma-test db verify`\n',
    );
  });

  it('gives them in --json', async () => {
    expect((await run(['--json'])).envelope).toMatchObject({
      ok: false,
      error: { code: 'CONTRACT.EXAMPLE' },
      nextActions: [
        { kind: 'run-command', label: 'Sign the database', command: 'prisma-test db sign' },
        { kind: 'open-url', label: 'Read the guide', url: 'https://example.com/guide' },
        { kind: 'user-choice', label: 'Or restore the file, then run `prisma-test db verify`' },
      ],
    });
  });
});

describe('normalizeError', () => {
  describe('a prisma/prisma error carrying fix prose', () => {
    const raised = new CliStructuredError('MIGRATION.SPACE_NOT_FOUND', 'Unknown contract space', {
      why: 'No directory named "billing" exists under the migrations root.',
      fix: 'Run `{bin} migration list` to see every space.',
      where: { path: '/app/migrations' },
      meta: { spaceId: 'billing' },
    });

    it('carries the code, summary and structured fields through unchanged', () => {
      const normalized = normalizeError(raised);

      expect(normalized.toEnvelope()).toEqual({
        ok: false,
        code: 'MIGRATION.SPACE_NOT_FOUND',
        severity: 'error',
        summary: 'Unknown contract space',
        why: 'No directory named "billing" exists under the migrations root.',
        where: { path: '/app/migrations' },
        meta: { spaceId: 'billing' },
        nextActions: [
          { kind: 'user-choice', label: 'Run `{bin} migration list` to see every space.' },
        ],
      });
    });

    it('splits multi-line fix prose into one action per line, each with its indentation', () => {
      const multiline = new CliStructuredError(
        'MIGRATION.PATH_UNREACHABLE',
        'Cannot reach target',
        {
          fix: 'Plan the missing edge, then apply it:\n  1. {bin} migration plan\n  2. {bin} db migrate',
        },
      );

      expect(normalizeError(multiline).nextActions).toEqual([
        { kind: 'user-choice', label: 'Plan the missing edge, then apply it:' },
        { kind: 'user-choice', label: '  1. {bin} migration plan' },
        { kind: 'user-choice', label: '  2. {bin} db migrate' },
      ]);
    });
  });

  describe('an error with no fix', () => {
    it('produces an empty next-action list rather than undefined', () => {
      const raised = new CliStructuredError('CLI.UNEXPECTED', 'Something went wrong');

      expect(normalizeError(raised).nextActions).toEqual([]);
    });
  });

  describe('a CLI factory carrying typed actions', () => {
    const raised = errorSpaceNotFound('billing', ['app']);

    it('keeps the typed actions instead of deriving them from the prose', () => {
      expect(normalizeError(raised).nextActions).toEqual([
        { kind: 'user-choice', label: 'Pick one of: app' },
        {
          kind: 'run-command',
          label: "Or see every space's migrations, with no --space",
          command: '{bin} migration list',
        },
      ]);
    });

    it('drops the fix prose of an error that carries both', () => {
      const both = new CliStructuredError('CLI.EXAMPLE', 'It failed', {
        fix: 'Sign the database.',
        nextActions: [runCommandAction('Sign the database', '{bin} db sign')],
      });
      expect(normalizeError(both).toEnvelope()).not.toHaveProperty('fix');
    });
  });

  describe('a structuredError() value, which carries no toEnvelope method', () => {
    const raised = structuredError('CONTRACT.VALIDATION_FAILED', 'Contract is not valid', {
      why: 'storage.storageHash is missing',
      fix: 'Run `{bin} contract emit` to regenerate.',
      where: { path: '/app/contract.json' },
      meta: { target: 'postgres' },
    });

    it('keeps every structured field instead of flattening to CLI.UNEXPECTED', () => {
      expect(normalizeError(raised).toEnvelope()).toEqual({
        ok: false,
        code: 'CONTRACT.VALIDATION_FAILED',
        severity: 'error',
        summary: 'Contract is not valid',
        why: 'storage.storageHash is missing',
        where: { path: '/app/contract.json' },
        meta: { target: 'postgres' },
        nextActions: [{ kind: 'user-choice', label: 'Run `{bin} contract emit` to regenerate.' }],
      });
    });
  });

  describe('an error whose code is not a dotted NAMESPACE.SUBCODE', () => {
    it('settles as CLI.UNEXPECTED rather than emitting a code the protocol rejects', () => {
      const raised = Object.assign(new Error('Something broke'), { code: 'UNEXPECTED' });

      expect(normalizeError(raised).toEnvelope()).toEqual({
        ok: false,
        code: 'CLI.UNEXPECTED',
        severity: 'error',
        summary: 'Something broke',
        meta: { code: 'UNEXPECTED' },
        nextActions: [],
      });
    });

    it('keeps a filesystem errno in meta so the cause survives the flattening', () => {
      const raised = Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' });

      expect(normalizeError(raised).toEnvelope()).toMatchObject({
        code: 'CLI.UNEXPECTED',
        meta: { code: 'ENOENT' },
      });
    });
  });

  describe('an already-conformant engine error', () => {
    const conformant = new EngineStructuredError('CLI.CONSENT_REQUIRED', 'Consent is required', {
      nextActions: [{ kind: 'run-command', label: 'Confirm', command: '{bin} db update' }],
    });

    it('is returned untouched', () => {
      expect(normalizeError(conformant)).toBe(conformant);
    });
  });

  describe('a prisma/prisma error carrying accompanying findings', () => {
    const finding = {
      code: 'PSL.FIXTURE_VIEW_UNSUPPORTED' as const,
      severity: 'error' as const,
      summary: 'schema.prisma:9:1 View "ActiveUsers" is not supported',
      nextActions: [],
      where: { path: 'schema.prisma', line: 9 },
    };

    it('hands the findings to the engine so it prints and serializes them', () => {
      const raised = new CliStructuredError('CONTRACT.SOURCE_LOAD_FAILED', 'Failed to resolve', {
        fix: 'Edit the schema where each diagnostic points.',
        diagnostics: [finding],
      });

      expect(normalizeError(raised).diagnostics).toEqual([finding]);
    });
  });

  describe('a bare throw', () => {
    it('wraps an Error as CLI.UNEXPECTED with its message', () => {
      const normalized = normalizeError(new Error('connection reset'));

      expect(normalized.toEnvelope()).toEqual({
        ok: false,
        code: 'CLI.UNEXPECTED',
        severity: 'error',
        summary: 'connection reset',
        nextActions: [],
      });
    });

    it('keeps the original as the cause', () => {
      const thrown = new Error('connection reset');

      expect(normalizeError(thrown).cause).toBe(thrown);
    });

    it('wraps a non-Error throw by stringifying it', () => {
      expect(normalizeError('just a string').toEnvelope()).toMatchObject({
        code: 'CLI.UNEXPECTED',
        summary: 'just a string',
      });
    });

    it('describes a throw with no useful message', () => {
      expect(normalizeError(undefined).toEnvelope()).toMatchObject({
        code: 'CLI.UNEXPECTED',
        summary: 'undefined',
      });
    });
  });
});

describe('toEngineDiagnostic', () => {
  it('projects an error onto the protocol diagnostic shape', () => {
    const raised = new CliStructuredError('CONFIG.FILE_NOT_FOUND', 'Config file not found', {
      why: 'No prisma.config.ts in /app',
      fix: "Run '{bin} orm init' to create a config file",
      where: { path: '/app/prisma.config.ts' },
    });

    expect(toEngineDiagnostic(raised)).toEqual({
      code: 'CONFIG.FILE_NOT_FOUND',
      severity: 'error',
      summary: 'Config file not found',
      why: 'No prisma.config.ts in /app',
      where: { path: '/app/prisma.config.ts' },
      nextActions: [{ kind: 'user-choice', label: "Run '{bin} orm init' to create a config file" }],
    });
  });

  it('keeps the indentation of a fix line, so code in the advice keeps its layout', () => {
    const raised = new CliStructuredError('MIGRATION.PLANNING_FAILED', 'Planning failed', {
      fix: 'Add this call:\n\n  rawAggregate("users", [\n    { $match: {} },\n  ])  \n',
    });

    expect(toEngineDiagnostic(raised).nextActions.map(({ label }) => label)).toEqual([
      'Add this call:',
      '  rawAggregate("users", [',
      '    { $match: {} },',
      '  ])',
    ]);
  });

  it('always carries a next-action list', () => {
    const raised = new CliStructuredError('CLI.UNEXPECTED', 'Boom');

    expect(toEngineDiagnostic(raised).nextActions).toEqual([]);
  });
});
