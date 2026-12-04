import { CliStructuredError } from '@prisma/cli-engine/protocol';
import { describe, expect, it } from 'vitest';
import { runCommandsActions, withNextActions } from '../../src/utils/next-actions';

describe('runCommandsActions', () => {
  it('gives one command under the label', () => {
    expect(runCommandsActions('Install it', ['pnpm add dotenv'])).toEqual([
      { kind: 'run-command', label: 'Install it', command: 'pnpm add dotenv' },
    ]);
  });

  it('gives several commands as numbered steps, each with its own command', () => {
    expect(runCommandsActions('Install them', ['pnpm add a@1.0.0', 'pnpm add b'])).toEqual([
      { kind: 'run-command', label: 'Install them (step 1 of 2)', command: 'pnpm add a@1.0.0' },
      { kind: 'run-command', label: 'Install them (step 2 of 2)', command: 'pnpm add b' },
    ]);
  });
});

describe('withNextActions', () => {
  it('keeps every field of the error and adds the actions and meta', () => {
    const cause = new Error('exit 1');
    const error = new CliStructuredError('CLI.PACKAGE_MANAGER_FAILED', 'Installing failed.', {
      severity: 'error',
      why: 'pnpm exited with code 1.',
      nextActions: [{ kind: 'run-command', label: 'Run it yourself', command: 'pnpm add a' }],
      diagnostics: [],
      where: { path: 'package.json' },
      meta: { manager: 'pnpm' },
      docsUrl: 'https://example.com/errors',
      cause,
    });

    const extended = withNextActions(
      error,
      [{ kind: 'user-choice', label: 'Then run init again' }],
      { packagesAdded: ['a'] },
    );

    expect({
      code: extended.code,
      message: extended.message,
      severity: extended.severity,
      why: extended.why,
      nextActions: extended.nextActions,
      diagnostics: extended.diagnostics,
      where: extended.where,
      meta: extended.meta,
      docsUrl: extended.docsUrl,
      cause: extended.cause,
    }).toEqual({
      code: 'CLI.PACKAGE_MANAGER_FAILED',
      message: 'Installing failed.',
      severity: 'error',
      why: 'pnpm exited with code 1.',
      nextActions: [
        { kind: 'run-command', label: 'Run it yourself', command: 'pnpm add a' },
        { kind: 'user-choice', label: 'Then run init again' },
      ],
      diagnostics: [],
      where: { path: 'package.json' },
      meta: { manager: 'pnpm', packagesAdded: ['a'] },
      docsUrl: 'https://example.com/errors',
      cause: error,
    });
  });
});
