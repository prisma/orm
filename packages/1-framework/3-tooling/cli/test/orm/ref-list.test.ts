import { writeRef } from '@internal/migration-tools/refs';
import stripAnsi from 'strip-ansi';
import { afterEach, describe, expect, it } from 'vitest';
import { resultMatchingOutputSchema } from '../helpers/output-schema';
import {
  cleanupRefProjects,
  HASH_A,
  HASH_B,
  harness,
  refsDirIn,
  seedRefProject,
} from './ref-fixtures';

afterEach(cleanupRefProjects);

describe('ref list', () => {
  it('settles as a completed envelope listing every ref', async () => {
    const { dir } = await seedRefProject();
    await writeRef(refsDirIn(dir), 'staging', { hash: HASH_A, invariants: [] });

    const run = await harness().run(['migration', 'ref', 'list', '--json'], { cwd: dir });

    expect(run.exitCode).toBe(0);
    expect(run.envelope).toMatchObject({
      ok: true,
      exitCode: 0,
      result: { refs: [{ name: 'staging', hash: HASH_A, invariants: [] }] },
    });
  });

  it('prints a result its published schema describes', async () => {
    const { dir } = await seedRefProject();
    await writeRef(refsDirIn(dir), 'production', {
      hash: HASH_B,
      invariants: ['users_backfilled'],
      policies: { change: ['migrate'], dataProtection: { dataLoss: 'data-loss-forbidden' } },
    });

    const run = await harness().run(['migration', 'ref', 'list', '--json'], { cwd: dir });

    expect(resultMatchingOutputSchema('migration ref list', run.envelope)).toEqual({
      refs: [
        {
          name: 'production',
          hash: HASH_B,
          invariants: ['users_backfilled'],
          policies: { change: ['migrate'], dataProtection: { dataLoss: 'data-loss-forbidden' } },
        },
      ],
    });
  });

  it('draws the refs as a table the engine sizes', async () => {
    const { dir } = await seedRefProject();
    await writeRef(refsDirIn(dir), 'staging', { hash: HASH_A, invariants: [] });

    const run = await harness().run(['migration', 'ref', 'list'], {
      cwd: dir,
      isTty: { stdout: true },
    });

    expect(run.presented?.presentation.human).toEqual([
      {
        kind: 'table',
        columns: ['Ref', 'Contract'],
        rows: [[[{ text: 'staging', tone: 'ref' }], [{ text: HASH_A, tone: 'identifier' }]]],
      },
    ]);
  });

  it('renders the table with its heading and row on stderr', async () => {
    const { dir } = await seedRefProject();
    await writeRef(refsDirIn(dir), 'staging', { hash: HASH_A, invariants: [] });

    const run = await harness().run(['migration', 'ref', 'list'], {
      cwd: dir,
      isTty: { stdout: true, stderr: true },
    });
    const rendered = stripAnsi(run.stderr)
      .split('\n')
      .map((line) => line.trimEnd())
      .filter((line) => line.length > 0);

    expect(rendered).toEqual(['Ref      Contract', `staging  ${HASH_A}`]);
    expect(run.stdout).toBe('');
  });

  it('lists every pointer file it finds, sorted by name', async () => {
    const { dir } = await seedRefProject();
    await writeRef(refsDirIn(dir), 'staging', { hash: HASH_A, invariants: [] });
    await writeRef(refsDirIn(dir), 'production', { hash: HASH_B, invariants: [] });

    const run = await harness().run(['migration', 'ref', 'list', '--json'], { cwd: dir });

    expect(run.presented?.data).toEqual({
      refs: [
        { name: 'production', hash: HASH_B, invariants: [] },
        { name: 'staging', hash: HASH_A, invariants: [] },
      ],
    });
  });

  it('adds the invariants column only when a ref carries invariants', async () => {
    const { dir } = await seedRefProject();
    await writeRef(refsDirIn(dir), 'staging', { hash: HASH_A, invariants: ['users_backfilled'] });

    const run = await harness().run(['migration', 'ref', 'list'], {
      cwd: dir,
      isTty: { stdout: true },
    });

    expect(run.presented?.presentation.human).toEqual([
      {
        kind: 'table',
        columns: ['Ref', 'Contract', 'Invariants'],
        rows: [
          [
            [{ text: 'staging', tone: 'ref' }],
            [{ text: HASH_A, tone: 'identifier' }],
            'users_backfilled',
          ],
        ],
      },
    ]);
  });

  it('adds the policies column only when a ref declares policies, leaving data lines and JSON as they were', async () => {
    const { dir } = await seedRefProject();
    const policies = {
      change: ['migrate'],
      dataProtection: { dataLoss: 'data-loss-forbidden' },
    } as const;
    await writeRef(refsDirIn(dir), 'production', { hash: HASH_B, invariants: [], policies });
    await writeRef(refsDirIn(dir), 'staging', { hash: HASH_A, invariants: [] });

    const run = await harness().run(['migration', 'ref', 'list'], {
      cwd: dir,
      isTty: { stdout: true },
    });

    expect(run.presented?.presentation.human).toEqual([
      {
        kind: 'table',
        columns: ['Ref', 'Contract', 'Policies'],
        rows: [
          [
            [{ text: 'production', tone: 'ref' }],
            [{ text: HASH_B, tone: 'identifier' }],
            'change: migrate; dataProtection.dataLoss: data-loss-forbidden',
          ],
          [[{ text: 'staging', tone: 'ref' }], [{ text: HASH_A, tone: 'identifier' }], ''],
        ],
      },
    ]);
    expect(run.presented?.data).toEqual({
      refs: [
        { name: 'production', hash: HASH_B, invariants: [], policies },
        { name: 'staging', hash: HASH_A, invariants: [] },
      ],
    });
    expect((await harness().run(['migration', 'ref', 'list'], { cwd: dir })).stdout).toBe(
      `production\t${HASH_B}\t\nstaging\t${HASH_A}\t\n`,
    );
  });

  it('says so when the project has no refs', async () => {
    const { dir } = await seedRefProject();

    const run = await harness().run(['migration', 'ref', 'list'], {
      cwd: dir,
      isTty: { stdout: true },
    });

    expect(run.presented?.data).toEqual({ refs: [] });
    expect(run.presented?.presentation.human).toEqual([
      { kind: 'summary', status: 'info', text: 'No refs defined' },
    ]);
  });

  it('prints one data line per ref: its name, contract hash and invariants', async () => {
    const { dir } = await seedRefProject();
    await writeRef(refsDirIn(dir), 'production', {
      hash: HASH_B,
      invariants: ['users_backfilled', 'emails_lowercased'],
    });
    await writeRef(refsDirIn(dir), 'staging', { hash: HASH_A, invariants: [] });

    const run = await harness().run(['migration', 'ref', 'list'], { cwd: dir });

    expect(run.stdout).toBe(
      `production\t${HASH_B}\tusers_backfilled,emails_lowercased\nstaging\t${HASH_A}\t\n`,
    );
  });

  it('prints nothing when the project has no refs', async () => {
    const { dir } = await seedRefProject();

    const run = await harness().run(['migration', 'ref', 'list'], { cwd: dir });

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe('');
  });
});
