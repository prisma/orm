import { describe, expect, it } from 'vitest';
import { errorConfigFileNotFound, errorContractValidationFailed } from '../src/control';
import {
  errorSignatureMismatch,
  errorSignatureMissing,
  errorSignatureRowCorrupt,
} from '../src/execution';
import { errorMigrationFileMissing } from '../src/migration';

describe('converted factories carry typed nextActions', () => {
  it('errorConfigFileNotFound', () => {
    const error = errorConfigFileNotFound();

    expect(error.nextActions).toEqual([
      { kind: 'run-command', label: 'Create a config file', command: '{bin} orm init' },
    ]);
  });

  it('errorContractValidationFailed', () => {
    const error = errorContractValidationFailed('storage hash mismatch');

    expect(error.nextActions).toEqual([
      {
        kind: 'open-url',
        label:
          'If an earlier release emitted this contract, follow the app upgrade instructions of each release since, which rewrite the contract and its migration snapshots',
        url: 'https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app',
      },
      {
        kind: 'run-command',
        label: 'If this release emitted the contract, re-emit it, then try again',
        command: '{bin} contract emit',
      },
      {
        kind: 'edit-file',
        label:
          'Or, if this release emitted the contract and you edited contract.json by hand, fix contract.json, and try again',
        reason: 'storage hash mismatch',
      },
    ]);
  });

  it('errorContractValidationFailed on a contract snapshot advises upgrading or restoring it, not emitting it', () => {
    const error = errorContractValidationFailed('zzz must be removed', { artifact: 'snapshot' });

    expect(error.nextActions).toEqual([
      {
        kind: 'user-choice',
        label: 'If the file was edited by hand, restore it from version control',
      },
      {
        kind: 'open-url',
        label:
          'If an earlier release wrote this snapshot, follow the app upgrade instructions of each release since, which rewrite the contract and its migration snapshots',
        url: 'https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app',
      },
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

    expect(error.nextActions).toEqual([
      {
        kind: 'user-choice',
        label: 'If the file was edited by hand, restore it from version control',
      },
      {
        kind: 'open-url',
        label:
          'If an earlier release wrote this snapshot, follow the app upgrade instructions of each release since, which rewrite the contract and its migration snapshots',
        url: 'https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app',
      },
      {
        kind: 'run-command',
        label:
          'Or delete migrations/snapshots/abc and run this command, which applies any pending migrations, then writes the snapshot again',
        command: '{bin} db migrate --advance-ref db',
      },
    ]);
  });

  it('errorSignatureMissing', () => {
    const error = errorSignatureMissing();

    expect(error.nextActions).toEqual([
      {
        kind: 'user-choice',
        label:
          'Sign the database with `{bin} db sign`, and the --db and --config that you gave, if any',
      },
    ]);
  });

  it("errorSignatureMissing gives the caller's next actions in place of its own", () => {
    const nextActions = [
      {
        kind: 'run-command',
        label: 'Sign the database',
        command: '{bin} db sign --db <url> --config app/prisma.config.ts',
      },
    ] as const;

    expect(errorSignatureMissing({ nextActions }).nextActions).toEqual(nextActions);
  });

  it('errorSignatureMismatch gives only the command that reads as a run-command, since it has not read the change policy', () => {
    expect(errorSignatureMismatch().nextActions).toEqual([
      {
        kind: 'run-command',
        label: 'See whether migrations on disk lead to this contract',
        command: '{bin} migration status',
      },
      {
        kind: 'user-choice',
        label:
          "If migrations on disk lead to this contract and the database's change policy permits migrate, apply them with `{bin} db migrate`, and the --db and --config that you gave, if any",
      },
      {
        kind: 'user-choice',
        label:
          "If this contract is the one the database should be at, no migration leads to it, and the database's change policy permits reconcile, change the database to it with `{bin} db update`, and the --db and --config that you gave, if any",
      },
      {
        kind: 'user-choice',
        label: "If this contract is older than the database's, deploy the newer contract instead.",
      },
    ]);
  });

  it('errorSignatureRowCorrupt says to delete the row before it signs again', () => {
    const error = errorSignatureRowCorrupt({
      why: 'core_hash must be a string',
      space: 'app',
      signatureLocation: 'prisma.signatures',
    });

    expect(error.nextActions).toEqual([
      {
        kind: 'user-choice',
        label:
          "Where the database's change policy permits reconcile, delete the row, then write a fresh signature with `{bin} db sign`, and the --db and --config that you gave, if any",
      },
      {
        kind: 'user-choice',
        label:
          "Where the database's change policy does not permit reconcile, report the row to whoever owns the database.",
      },
    ]);
  });

  it('errorMigrationFileMissing', () => {
    const error = errorMigrationFileMissing('migrations/0001_init');

    expect(error.nextActions).toEqual([
      {
        kind: 'run-command',
        label: 'Scaffold an empty migration',
        command: '{bin} migration new',
      },
      {
        kind: 'run-command',
        label: 'Or scaffold a migration from a contract diff',
        command: '{bin} migration plan',
      },
    ]);
  });
});
