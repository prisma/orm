import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { errorOpsOutOfDate } from '../../src/utils/cli-errors';

describe('MIGRATION.OPS_OUT_OF_DATE', () => {
  let cwd: string;
  const migration = (...path: readonly string[]) => {
    const directory = join(cwd, ...path);
    mkdirSync(directory, { recursive: true });
    return directory;
  };

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), 'ops-out-of-date-'));
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  it('says to stop for a deployed migration first, then how to write ops.json again and deploy', () => {
    const directory = migration('migrations/app/20261224T0830_display_name');
    const error = errorOpsOutOfDate(directory, {
      cwd,
      configPath: undefined,
      dbGiven: false,
    });

    expect(error).toMatchObject({
      code: 'MIGRATION.OPS_OUT_OF_DATE',
      message: 'migration.ts has changed since ops.json was written from it',
      why: 'db migrate runs migrations/app/20261224T0830_display_name/ops.json, so a change to the operations in migration.ts would not run.',
      meta: { directory },
    });
    expect(error.nextActions).toEqual([
      {
        kind: 'user-choice',
        label:
          'If a deployed database has already passed this migration, stop: it would never get a change made here, so the change may belong in a new migration. The prisma-8 skill\'s "ops.json is out of date" says how to tell',
      },
      {
        kind: 'run-command',
        label: 'Otherwise write ops.json again',
        command: 'node migrations/app/20261224T0830_display_name/migration.ts',
      },
      {
        kind: 'run-command',
        label: 'Commit the folder, then deploy again or run',
        command: '{bin} db migrate',
      },
    ]);
  });

  it('repeats the flags the user gave in its commands', () => {
    const error = errorOpsOutOfDate(migration('app/migrations/app/1_a'), {
      cwd,
      configPath: 'app/prisma.config.ts',
      dbGiven: true,
      rerunArgs: ['--to', 'production'],
    });

    expect(error.nextActions.flatMap(({ command }) => command ?? [])).toEqual([
      'node app/migrations/app/1_a/migration.ts --config app/prisma.config.ts',
      '{bin} db migrate --to production --config app/prisma.config.ts --db <url>',
    ]);
  });

  it('gives an installed package its own advice', () => {
    const error = errorOpsOutOfDate(migration('node_modules/@acme/orders/migrations/app/1_a'), {
      cwd,
      configPath: undefined,
      dbGiven: false,
    });

    expect(error.nextActions).toEqual([
      {
        kind: 'user-choice',
        label:
          'This migration comes with an installed package. Install a version of the package whose ops.json is up to date, or report it to the author of the package',
      },
    ]);
    expect(error.fix).toBe(error.nextActions[0]?.label);
  });
});
