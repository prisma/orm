import { describe, expect, it } from 'vitest';
import { errorConfigFileNotFound, errorContractValidationFailed } from '../src/control';
import { errorMarkerMissing, errorMarkerRequired, errorMarkerRowCorrupt } from '../src/execution';
import { errorMigrationFileMissing } from '../src/migration';

/**
 * Every converted factory in this package, paired with the remediation it used
 * to carry as `fix` prose. `fix` is still asserted: both fields exist while the
 * remaining raise sites convert.
 */
describe('converted factories carry typed nextActions', () => {
  it('errorConfigFileNotFound', () => {
    const error = errorConfigFileNotFound();

    expect(error.fix).toBe("Run '{bin} orm init' to create a config file");
    expect(error.nextActions).toEqual([
      { kind: 'run-command', label: 'Create a config file', command: '{bin} orm init' },
    ]);
  });

  it('errorContractValidationFailed', () => {
    const error = errorContractValidationFailed('storage hash mismatch');

    expect(error.fix).toBe(
      'If an earlier release emitted this contract, follow the app upgrade instructions of each release since, which rewrite the contract and its migration snapshots: https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app. If this release emitted it, re-run `{bin} contract emit`, or fix the contract file if you edited it, and try again',
    );
    expect(error.nextActions).toEqual([
      {
        kind: 'open-url',
        label: 'If an earlier release emitted the contract, follow the app upgrade instructions',
        url: 'https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app',
      },
      {
        kind: 'run-command',
        label: 'If this release emitted the contract, re-emit it',
        command: '{bin} contract emit',
      },
      {
        kind: 'edit-file',
        label: 'Fix the contract file, then re-run the command',
        reason: 'storage hash mismatch',
      },
    ]);
  });

  it('errorContractValidationFailed on a contract snapshot advises upgrading or restoring it, not emitting it', () => {
    const error = errorContractValidationFailed('zzz must be removed', { artifact: 'snapshot' });

    expect(error.fix).not.toContain('no command rewrites it');
    expect(error.nextActions?.map(({ label }) => label)).toEqual([
      'If the file was edited by hand, restore it from version control',
      'If an earlier release wrote the snapshot, follow the app upgrade instructions',
    ]);
  });

  it('errorContractValidationFailed on a contract snapshot a command writes again advises deleting it and running that command', () => {
    const error = errorContractValidationFailed('zzz must be removed', {
      artifact: 'snapshot',
      rewrittenBy: {
        snapshotDirectory: 'migrations/snapshots/abc',
        command: '{bin} db migrate --advance-ref db',
        effect: 'applies any pending migrations, then writes the snapshot again',
      },
    });

    expect(error.fix).toContain(
      'Or delete migrations/snapshots/abc and run `{bin} db migrate --advance-ref db`, which applies any pending migrations, then writes the snapshot again.',
    );
    expect(error.nextActions).toEqual([
      {
        kind: 'user-choice',
        label: 'If the file was edited by hand, restore it from version control',
      },
      expect.objectContaining({ kind: 'open-url' }),
      {
        kind: 'run-command',
        label:
          'Or delete migrations/snapshots/abc and run this command, which applies any pending migrations, then writes the snapshot again',
        command: '{bin} db migrate --advance-ref db',
      },
    ]);
  });

  it('errorMarkerMissing', () => {
    const error = errorMarkerMissing();

    expect(error.fix).toBe('Run `{bin} db sign --db <url>` to sign the database');
    expect(error.nextActions).toEqual([
      { kind: 'run-command', label: 'Sign the database', command: '{bin} db sign --db <url>' },
    ]);
  });

  it('errorMarkerRowCorrupt', () => {
    const error = errorMarkerRowCorrupt({
      why: 'core_hash must be a string',
      space: 'app',
      markerLocation: 'prisma_contract.marker',
    });

    expect(error.nextActions).toEqual([
      {
        kind: 'run-command',
        label: 'Write a fresh marker',
        command: '{bin} db sign --db <url>',
        reason:
          'Delete the invalid prisma_contract.marker row for space "app" first — this command then writes a valid one. It needs a change policy that permits reconcile; if the database\'s does not, report the row to whoever owns the database instead.',
      },
    ]);
  });

  it('errorMarkerRequired defaults to signing the database', () => {
    const error = errorMarkerRequired();

    expect(error.fix).toBe('Run `{bin} db init` first to sign the database');
    expect(error.nextActions).toEqual([
      { kind: 'run-command', label: 'Sign the database', command: '{bin} db init' },
    ]);
  });

  it('errorMarkerRequired lets a caller replace the default actions', () => {
    const nextActions = [{ kind: 'done', label: 'Nothing to do' }] as const;
    const error = errorMarkerRequired({ nextActions });

    expect(error.nextActions).toEqual(nextActions);
  });

  it('errorMigrationFileMissing', () => {
    const error = errorMigrationFileMissing('migrations/0001_init');

    expect(error.fix).toBe('Scaffold one with `{bin} migration new` or `{bin} migration plan`.');
    expect(error.nextActions).toEqual([
      {
        kind: 'run-command',
        label: 'Scaffold an empty migration',
        command: '{bin} migration new',
      },
      {
        kind: 'run-command',
        label: 'Scaffold a migration from a contract diff',
        command: '{bin} migration plan',
      },
    ]);
  });
});
