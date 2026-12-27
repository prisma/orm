import {
  migrationRunnerFailure,
  type SchemaDiffIssue,
} from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import type { RunnerFailureFacts } from '../../src/control-api/types';
import { migrateRunnerFailureError } from '../../src/utils/migrate-failure';
import { chooseAction } from '../../src/utils/next-actions';

const PROJECT = { cwd: '/work/app', configPath: undefined, dbGiven: false };
const REASON =
  'No ref names contract sha256:abc, and with no migrations `migration plan` starts only from `@empty` or a ref';

const KEEP = `Keep \`migrations/app/20261012T1041_lossy\`: no migration plan can replace it once it is deleted. ${REASON}.`;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const failedMigration = {
  directory: '/work/app/migrations/app/20261012T1041_lossy',
  replanFrom: { kind: 'none', reason: REASON },
} as const;

function adviceOf(facts: RunnerFailureFacts, schemaIssues?: readonly SchemaDiffIssue[]) {
  const failure = migrationRunnerFailure('MIGRATION.EXECUTION_FAILED', 'The apply failed', {
    meta: { databaseUnchanged: true, ...(schemaIssues === undefined ? {} : { schemaIssues }) },
  });
  return (
    migrateRunnerFailureError(failure, facts, failedMigration, PROJECT, true).nextActions ?? []
  ).map(({ label }) => label);
}

describe('the advice for a failed migration no plan can replace once it is deleted', () => {
  it.each<{ readonly name: string; readonly facts: RunnerFailureFacts }>([
    {
      name: 'a cast that met a value it cannot cast',
      facts: { failedTypeChange: { field: 'User.age', by: 'cast', reason: 'value' } },
    },
    {
      name: 'rows holding an enum value the migration removes',
      facts: {
        rowsHoldingValue: [
          { enumValue: 'Status.ARCHIVED', enumName: 'Status', value: 'archived', rows: 2 },
        ],
      },
    },
    {
      name: 'rows without a value for a new required field',
      facts: {
        rowsWithoutValue: [
          { field: 'User.email', reason: 'newField', rows: 3, discriminator: false },
        ],
      },
    },
  ])('keeps the migration for $name, and says why it cannot be planned again', ({ facts }) => {
    const labels = adviceOf(facts);

    expect(labels.join('\n')).not.toMatch(/[Dd]elete `migrations\/app\/20261012T1041_lossy`/);
    expect(labels[0]).toMatch(new RegExp(`^${escaped(`${KEEP} `)}`));
    expect(labels.filter((label) => label.includes('Keep `'))).toHaveLength(1);
  });

  it.each<{ readonly name: string; readonly facts: RunnerFailureFacts }>([
    {
      name: 'rows holding an enum value the migration removes',
      facts: {
        rowsHoldingValue: [
          { enumValue: 'Status.ARCHIVED', enumName: 'Status', value: 'archived', rows: 2 },
        ],
      },
    },
    {
      name: 'rows without a value for a new required field',
      facts: {
        rowsWithoutValue: [
          { field: 'User.email', reason: 'newField', rows: 3, discriminator: false },
        ],
      },
    },
    {
      name: 'rows holding NULL beside a new required field',
      facts: {
        rowsWithoutValue: [
          { field: 'User.age', reason: 'nullValues', rows: 2, discriminator: false },
          { field: 'User.email', reason: 'newField', rows: 3, discriminator: false },
        ],
      },
    },
  ])('for $name, says to change the migration in place and plans nothing again', ({ facts }) => {
    const labels = adviceOf(facts);

    expect(labels.join('\n')).not.toMatch(/plan (it|the migration) again/);
    expect(labels).toContainEqual(
      expect.stringMatching(
        /`migrations\/app\/20261012T1041_lossy\/migration\.ts`.*; then run `node migrations\/app\/20261012T1041_lossy\/migration\.ts`; then run `\{bin\} db migrate`$/,
      ),
    );
  });

  it('keeps the migration when the schema check fails, and names the edit to its operations', () => {
    const labels = adviceOf({}, [
      { kind: 'missing_table', table: 'user', message: 'Table "user" is missing' } as never,
    ]);

    expect(labels.join('\n')).not.toMatch(/delete `migrations\/app\/20261012T1041_lossy`/);
    expect(labels).toContainEqual(
      expect.stringContaining('change its operations to resolve the issues listed'),
    );
  });

  it('offers another value beside the edit in place for a cast that met a value it cannot cast', () => {
    expect(
      adviceOf({ failedTypeChange: { field: 'User.age', by: 'cast', reason: 'value' } }),
    ).toEqual([
      `${KEEP} A value of field "User.age" cannot be converted to its new type by the database's cast. \`migrations/app/20261012T1041_lossy/migration.ts\` changes field "User.age" with the database's cast, which met a value it cannot cast: replace that cast with your own conversion of the values; then run \`node migrations/app/20261012T1041_lossy/migration.ts\`; then run \`{bin} db migrate\``,
      "Or: Change the value the failure names so the database's cast accepts it, then run `{bin} db migrate`",
    ]);
  });

  it('for rows holding an enum value, gives the whole in-place edit in order', () => {
    expect(
      adviceOf({
        rowsHoldingValue: [
          { enumValue: 'Status.ARCHIVED', enumName: 'Status', value: 'archived', rows: 2 },
        ],
      }),
    ).toEqual([
      `${KEEP} To keep that data, add an operation to \`migrations/app/20261012T1041_lossy/migration.ts\` that updates the rows holding "archived" to a stored value the enum keeps, before the operation that removes it; then run \`node migrations/app/20261012T1041_lossy/migration.ts\`; then run \`{bin} db migrate\``,
    ]);
  });
});

describe('the advice for a failed migration of an extension', () => {
  it('warns first not to edit or plan it, because that holds for both ways out', () => {
    const failure = migrationRunnerFailure('MIGRATION.EXECUTION_FAILED', 'The apply failed', {
      meta: { databaseUnchanged: true },
    });
    const error = migrateRunnerFailureError(
      failure,
      {},
      { ...failedMigration, extensionSpaceId: 'pgvector' },
      PROJECT,
      true,
    );

    expect(error.nextActions).toEqual([
      chooseAction(
        'The failed migration belongs to extension space "pgvector", whose migrations come with the extension and `migration plan` does not plan, so do not edit or plan it again. Do what the message says, or fix what it names, then run `{bin} db migrate`',
      ),
      chooseAction(
        "Or: Ask the extension's author for a version whose migrations apply to this database",
      ),
    ]);
  });
});
