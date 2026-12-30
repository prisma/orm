import {
  type DiffableNode,
  type MigrationRunnerFailure,
  migrationRunnerFailure,
  type SchemaDiffIssue,
  schemaCheckWhy,
} from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { describe, expect, it } from 'vitest';
import { runnerFailureFacts } from '../../src/control-api/operations/run-migration';
import { dbInitRunnerFailureError } from '../../src/utils/db-init-failure';
import { dbUpdateRunnerFailureError } from '../../src/utils/db-update-failure';
import { migrateRunnerFailureError } from '../../src/utils/migrate-failure';
import { chooseAction, editFileAction } from '../../src/utils/next-actions';
import { originOf, toEmitted } from './plan-origins';
import { onDisk, type WrittenMigration } from './runner-failure-errors';

const node: DiffableNode = {
  id: 'default',
  nodeKind: 'sql-column-default',
  isEqualTo: () => false,
  children: () => [],
};

const explained: SchemaDiffIssue = {
  path: ['database', 'public', 'Event', 'column:at', 'default'],
  expected: node,
  actual: node,
  explanation: {
    text: 'The database reads this default back as sql`(now())`.',
    cause: 'possibly-equivalent',
  },
};
const plain: SchemaDiffIssue = {
  path: ['database', 'public', 'Event', 'column:id'],
  expected: node,
};

const RUNNER_WHY = 'The resulting database schema does not satisfy the destination contract.';
const LISTED =
  'The schema check after apply found: mismatch: database/public/Event/column:at/default. The database reads this default back as sql`(now())`; missing: database/public/Event/column:id.';
const PROJECT = '/work/app';
const invocation = { cwd: PROJECT, configPath: undefined, dbGiven: false };
const FROM = 'b'.repeat(64);

function schemaCheckFailure(
  issues: readonly SchemaDiffIssue[] | undefined,
  databaseUnchanged = true,
): MigrationRunnerFailure {
  return migrationRunnerFailure(
    'MIGRATION.SCHEMA_VERIFY_FAILED',
    'Database schema does not satisfy contract',
    {
      why: (issues === undefined ? undefined : schemaCheckWhy(issues)) ?? RUNNER_WHY,
      meta:
        issues === undefined ? { databaseUnchanged } : { schemaIssues: issues, databaseUnchanged },
    },
  );
}

const CONTRACT_CAUSE = (directory: string, plan: string) =>
  `If the contract source does not describe the schema you want, change it to resolve the issues listed; then run \`{bin} contract emit\`; then copy any code you wrote in the migration.ts of ${directory}; then delete ${directory}; then plan the migration again with \`${plan}\`; then add the code you copied to the migration.ts that plan writes; then run that migration.ts with the \`node\` command \`migration plan\` prints; then run \`{bin} db migrate\``;
const MIGRATION_CAUSE = (file: string, run: string, migrate = '`{bin} db migrate`') =>
  `If ${file} does not reach its destination contract, for example after a hand edit, and no other database has applied that migration, change its operations to resolve the issues listed; then ${run}; then run ${migrate}. If another database has applied it, do not change it, since running its migration.ts changes its hash and that database keeps the schema the old operations gave it. The same operations reached the destination contract there, so look for how this database, or the database server it runs on, differs from that one, starting from the issues listed, and resolve it with whoever looks after the other databases`;
const INITIAL = 'migrations/app/20261015T1200_initial';

const withoutIssues = schemaCheckFailure(undefined);

function migrateError(
  failure: MigrationRunnerFailure,
  failedMigration: WrittenMigration | undefined = undefined,
  rerunArgs: readonly string[] = [],
  targetRef: string | undefined = undefined,
  refToAdvance: string | undefined = undefined,
) {
  return migrateRunnerFailureError(
    failure,
    runnerFailureFacts(failure, []),
    failedMigration === undefined ? undefined : onDisk(failedMigration),
    {
      ...invocation,
      rerunArgs,
      ...(targetRef === undefined ? {} : { targetRef }),
      ...(refToAdvance === undefined ? {} : { refToAdvance }),
    },
    true,
  );
}

function dbUpdateError(failure: MigrationRunnerFailure) {
  return dbUpdateRunnerFailureError(failure, runnerFailureFacts(failure, []), {
    migrationPlan: toEmitted(originOf(undefined)),
    invocation,
  });
}

function dbInitError(failure: MigrationRunnerFailure) {
  return dbInitRunnerFailureError(failure, runnerFailureFacts(failure, []), invocation);
}

describe('a failed schema check after apply', () => {
  describe('on db migrate', () => {
    it('lists the issues in its why, and says how to plan the failed migration again', () => {
      const failure = schemaCheckFailure([explained, plain]);
      const error = migrateError(failure, {
        directory: `${PROJECT}/migrations/app/20261015T1200_initial`,
        from: FROM,
      });
      expect({
        code: error.code,
        message: error.message,
        why: error.why,
        nextActions: error.nextActions,
        meta: error.meta,
        cause: error.cause,
      }).toEqual({
        code: 'MIGRATION.SCHEMA_VERIFY_FAILED',
        message: 'Database schema does not satisfy contract',
        why: LISTED,
        nextActions: [
          editFileAction(
            'If the contract source does not describe the schema you want, change it to resolve the issues listed; then run `{bin} contract emit`; then copy any code you wrote in the migration.ts of `migrations/app/20261015T1200_initial`; then delete `migrations/app/20261015T1200_initial`; then plan the migration again with `{bin} migration plan --from bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb --name initial`; then add the code you copied to the migration.ts that plan writes; then run that migration.ts with the `node` command `migration plan` prints; then run `{bin} db migrate`',
          ),
          editFileAction(
            'Or: If `migrations/app/20261015T1200_initial/migration.ts` does not reach its destination contract, for example after a hand edit, and no other database has applied that migration, change its operations to resolve the issues listed; then run `node migrations/app/20261015T1200_initial/migration.ts`; then run `{bin} db migrate`. If another database has applied it, do not change it, since running its migration.ts changes its hash and that database keeps the schema the old operations gave it. The same operations reached the destination contract there, so look for how this database, or the database server it runs on, differs from that one, starting from the issues listed, and resolve it with whoever looks after the other databases',
          ),
        ],
        meta: { schemaIssues: [explained, plain], databaseUnchanged: true },
        cause: failure,
      });
      expect(error.cause).toBe(failure);
    });

    it('plans the first migration again from the empty contract', () => {
      expect(
        migrateError(schemaCheckFailure([explained]), {
          directory: `${PROJECT}/migrations/app/20261015T1200_initial`,
          from: EMPTY_CONTRACT_HASH,
        }).nextActions,
      ).toEqual([
        editFileAction(
          'If the contract source does not describe the schema you want, change it to resolve the issues listed; then run `{bin} contract emit`; then copy any code you wrote in the migration.ts of `migrations/app/20261015T1200_initial`; then delete `migrations/app/20261015T1200_initial`; then plan the migration again with `{bin} migration plan --from @empty --name initial`; then add the code you copied to the migration.ts that plan writes; then run that migration.ts with the `node` command `migration plan` prints; then run `{bin} db migrate`',
        ),
        editFileAction(
          'Or: If `migrations/app/20261015T1200_initial/migration.ts` does not reach its destination contract, for example after a hand edit, and no other database has applied that migration, change its operations to resolve the issues listed; then run `node migrations/app/20261015T1200_initial/migration.ts`; then run `{bin} db migrate`. If another database has applied it, do not change it, since running its migration.ts changes its hash and that database keeps the schema the old operations gave it. The same operations reached the destination contract there, so look for how this database, or the database server it runs on, differs from that one, starting from the issues listed, and resolve it with whoever looks after the other databases',
        ),
      ]);
    });

    it('names no migration directory when the runner names no migration, and points to the commands that find one', () => {
      expect(
        (migrateError(schemaCheckFailure([explained])).nextActions ?? []).map(({ label }) => label),
      ).toEqual([
        'If the contract source does not describe the schema you want, change it to resolve the issues listed; then run `{bin} contract emit`; then run `{bin} migration status`. If it prints a `migration plan`, run that; then run the migration.ts it writes with the `node` command it prints; then run `{bin} db migrate`. Otherwise run the command it prints',
        'Or: If a migration you edited by hand does not reach its destination contract, find it with `{bin} migration list`; then, if no other database has applied it, change its operations to resolve the issues listed; then run its migration.ts with `node`; then run `{bin} db migrate`. If another database has applied it, do not change it, since running its migration.ts changes its hash and that database keeps the schema the old operations gave it. The same operations reached the destination contract there, so look for how this database, or the database server it runs on, differs from that one, starting from the issues listed, and resolve it with whoever looks after the other databases',
      ]);
    });

    it('with --to, names no migration directory and says only how to fix a migration edited by hand, since a change of the contract source cannot move a fixed target', () => {
      expect(
        (
          migrateError(schemaCheckFailure([explained]), undefined, ['--to', 'production'])
            .nextActions ?? []
        ).map(({ label }) => label),
      ).toEqual([
        'If a migration you edited by hand does not reach its destination contract, find it with `{bin} migration list`; then, if no other database has applied it, change its operations to resolve the issues listed; then run its migration.ts with `node`; then run `{bin} db migrate --to production`. If another database has applied it, do not change it, since running its migration.ts changes its hash and that database keeps the schema the old operations gave it. The same operations reached the destination contract there, so look for how this database, or the database server it runs on, differs from that one, starting from the issues listed, and resolve it with whoever looks after the other databases',
      ]);
    });

    it('applies the migration planned again to the new contract with the flags that do not name the old target, and says the ref still names the old one', () => {
      const failed = { directory: `${PROJECT}/${INITIAL}`, from: FROM };
      const given = ['--to', 'production', '--advance-ref', 'staging', '--permit-policy-change'];
      const contractCause = (apply: string) =>
        CONTRACT_CAUSE(
          `\`${INITIAL}\``,
          `{bin} migration plan --from ${FROM} --name initial`,
        ).replace(/`\{bin\} db migrate`$/, apply);
      const migrationCause = `Or: ${MIGRATION_CAUSE(
        `\`${INITIAL}/migration.ts\``,
        `run \`node ${INITIAL}/migration.ts\``,
        '`{bin} db migrate --to production --advance-ref staging --permit-policy-change`',
      )}`;
      const labels = (targetRef: string | undefined) =>
        (migrateError(schemaCheckFailure([plain]), failed, given, targetRef).nextActions ?? []).map(
          ({ label }) => label,
        );
      expect([labels(undefined), labels('production')]).toEqual([
        [contractCause('`{bin} db migrate --advance-ref staging`'), migrationCause],
        [
          contractCause(
            "`{bin} db migrate --advance-ref staging`. That run goes to the emitted contract, not to the one `production` names. `production` still names the contract the failed run was going to. To point it at the emitted contract, run `{bin} migration ref set production <contract>` with the emitted contract's hash. That run records none of `production`'s policies. Once `production` names the emitted contract, run `{bin} db migrate --to production --advance-ref staging --permit-policy-change` to record them",
          ),
          migrationCause,
        ],
      ]);
    });

    it.each([
      ['--advance-ref names it', ['--to', 'staging', '--advance-ref', 'staging'], 'staging'],
      ['it is the db ref, which the run advances by default', ['--to', 'db'], 'db'],
    ] as const)('says the apply moves the ref its --to named when %s', (_, given, ref) => {
      const failed = { directory: `${PROJECT}/${INITIAL}`, from: FROM };
      const [contractCause] = (
        migrateError(schemaCheckFailure([plain]), failed, given, ref, ref).nextActions ?? []
      ).map(({ label }) => label);
      const apply = ref === 'db' ? '{bin} db migrate' : `{bin} db migrate --advance-ref ${ref}`;
      expect(contractCause).toBe(
        CONTRACT_CAUSE(
          `\`${INITIAL}\``,
          `{bin} migration plan --from ${FROM} --name initial`,
        ).replace(
          /`\{bin\} db migrate`$/,
          `\`${apply}\`. That run goes to the emitted contract, not to the one \`${ref}\` names. Once it succeeds, it moves \`${ref}\` to the emitted contract`,
        ),
      );
    });

    it('gives each cause its own next action, an edit of a file that names the commands to run after it', () => {
      const failed = { directory: `${PROJECT}/${INITIAL}`, from: FROM };
      expect(migrateError(schemaCheckFailure([plain]), failed).nextActions).toEqual([
        {
          kind: 'edit-file',
          label: CONTRACT_CAUSE(
            `\`${INITIAL}\``,
            `{bin} migration plan --from ${FROM} --name initial`,
          ),
        },
        {
          kind: 'edit-file',
          label: `Or: ${MIGRATION_CAUSE(
            `\`${INITIAL}/migration.ts\``,
            `run \`node ${INITIAL}/migration.ts\``,
          )}`,
        },
      ]);
    });

    it('gives the same advice whether or not the apply changed the database, which the runner says in its why', () => {
      expect(migrateError(schemaCheckFailure([plain], false)).nextActions).toEqual([
        editFileAction(
          'If the contract source does not describe the schema you want, change it to resolve the issues listed; then run `{bin} contract emit`; then run `{bin} migration status`. If it prints a `migration plan`, run that; then run the migration.ts it writes with the `node` command it prints; then run `{bin} db migrate`. Otherwise run the command it prints',
        ),
        editFileAction(
          'Or: If a migration you edited by hand does not reach its destination contract, find it with `{bin} migration list`; then, if no other database has applied it, change its operations to resolve the issues listed; then run its migration.ts with `node`; then run `{bin} db migrate`. If another database has applied it, do not change it, since running its migration.ts changes its hash and that database keeps the schema the old operations gave it. The same operations reached the destination contract there, so look for how this database, or the database server it runs on, differs from that one, starting from the issues listed, and resolve it with whoever looks after the other databases',
        ),
      ]);
    });

    it('keeps the runner why when the check reported no issues', () => {
      expect([migrateError(withoutIssues).why, migrateError(schemaCheckFailure([])).why]).toEqual([
        RUNNER_WHY,
        RUNNER_WHY,
      ]);
    });
  });

  describe('on db update', () => {
    it('lists the issues in its why, and says to change the contract', () => {
      const error = dbUpdateError(schemaCheckFailure([explained, plain]));
      expect({ why: error.why, nextActions: error.nextActions }).toEqual({
        why: LISTED,
        nextActions: [
          editFileAction(
            'Change the contract source to resolve the issues listed, re-run `{bin} contract emit`, then re-run `{bin} db update`',
          ),
        ],
      });
    });

    it('keeps the runner why and its advice for a failure that carries no issues', () => {
      const error = dbUpdateError(withoutIssues);
      expect({ why: error.why, nextActions: error.nextActions }).toEqual({
        why: RUNNER_WHY,
        nextActions: [
          chooseAction(
            'Do what the message says, or fix what it names, then re-run `{bin} db update`',
          ),
        ],
      });
    });
  });

  describe('on db init', () => {
    it('lists the issues in its why, and says to change the contract', () => {
      const error = dbInitError(schemaCheckFailure([explained, plain]));
      expect({ why: error.why, nextActions: error.nextActions }).toEqual({
        why: LISTED,
        nextActions: [
          editFileAction(
            'Change the contract source to resolve the issues listed, re-run `{bin} contract emit`, then re-run `{bin} db init`',
          ),
        ],
      });
    });

    it('keeps the runner why for a failure that carries no issues, and says to bring the database to the contract with db update', () => {
      const error = dbInitError(withoutIssues);
      expect({ why: error.why, nextActions: error.nextActions }).toEqual({
        why: RUNNER_WHY,
        nextActions: [
          chooseAction(
            'Fix the schema mismatch (db init is additive-only), or bring the database to the contract with `{bin} db update`, which moves the database without a reset, and asks before losing data unless the database permits it',
          ),
        ],
      });
    });
  });

  it("reports the runner's why unchanged on every command", () => {
    const failure = schemaCheckFailure([plain]);
    expect(
      [migrateError(failure), dbUpdateError(failure), dbInitError(failure)].map(
        (error) => error.why,
      ),
    ).toEqual([failure.why, failure.why, failure.why]);
  });
});
