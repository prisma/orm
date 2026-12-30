import { describe, expect, it } from 'vitest';
import { chooseAction } from '../../src/utils/next-actions';
import { errorDataProtectionForbids } from '../../src/utils/policy-errors';
import type { CliInvocation } from '../../src/utils/printed-command';

const invocation: CliInvocation = { cwd: '/work/app', configPath: undefined, dbGiven: true };

describe('errorDataProtectionForbids, the re-run to the emitted contract', () => {
  const dropColumn = {
    spaceId: 'app',
    dirName: '20261118T0900_drop_legacy',
    operationId: 'column.user.legacy_name.drop',
    subject: 'user.legacy_name',
    label: 'Drop column "legacy_name" from "user"',
  };
  const disableRls = {
    spaceId: 'app',
    dirName: '20261118T0900_drop_legacy',
    operationId: 'rowLevelSecurity.public.post.disable',
    subject: 'post',
    label: 'Disable row-level security on "post"',
  };
  const lossForbidden =
    "This database's data protection policy forbids losing data, so these operations cannot run on it.";

  describe('on db update and migration plan, a run with --to', () => {
    const { dirName: _dropMigration, ...plannedDrop } = dropColumn;
    const { dirName: _rlsMigration, ...plannedRls } = disableRls;
    const toProduction: CliInvocation = {
      ...invocation,
      rerunArgs: ['--to', 'production'],
      targetArgument: 'production',
      targetRef: 'production',
    };
    const fix = (
      command: 'db update' | 'migration plan',
      setting: 'dataLoss' | 'accessWidening',
      source: 'database' | 'ref',
      given: CliInvocation,
    ) =>
      errorDataProtectionForbids({
        spaceId: 'app',
        command,
        refusals: [
          {
            setting,
            source:
              source === 'ref' ? { kind: 'ref', refName: 'production' } : { kind: 'database' },
            operations: [setting === 'dataLoss' ? plannedDrop : plannedRls],
          },
        ],
        invocation: given,
      }).toEnvelope().nextActions;
    const keptRef =
      "`production` still names the contract the refused run was going to. To point it at the emitted contract, run `{bin} migration ref set production <contract>` with the emitted contract's hash.";
    const keptRefUpdate =
      '`production` still names the contract the refused run was going to. To also point it at the emitted contract, add `--advance-ref production` to that run.';

    it("refused by the database's own policy, runs to the emitted contract and says what becomes of the ref --to named", () => {
      expect([
        fix('db update', 'dataLoss', 'database', toProduction),
        fix('db update', 'dataLoss', 'database', { ...toProduction, refToAdvance: 'production' }),
        fix('db update', 'accessWidening', 'database', toProduction),
      ]).toEqual([
        [
          chooseAction(
            `${lossForbidden} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise put back in the contract source what these operations remove; then run \`{bin} contract emit\`; then run \`{bin} db update --db <url>\`. That run goes to the emitted contract, not to the one \`production\` names. ${keptRefUpdate}`,
          ),
        ],
        [
          chooseAction(
            `${lossForbidden} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise put back in the contract source what these operations remove; then run \`{bin} contract emit\`; then run \`{bin} db update --db <url>\`. That run goes to the emitted contract, not to the one \`production\` names. Once it succeeds, it moves \`production\` to the emitted contract.`,
          ),
        ],
        [
          chooseAction(
            `This database's data protection policy forbids changing who can read or write data, so these operations cannot run on it. Put the access rules back in the contract source as they were; then run \`{bin} contract emit\`; then run \`{bin} db update --db <url>\`. That run goes to the emitted contract, not to the one \`production\` names. ${keptRefUpdate}`,
          ),
        ],
      ]);
    });

    it('says to replace an advance-ref flag the run repeats, rather than add a second one', () => {
      expect([
        fix('db update', 'dataLoss', 'database', {
          ...toProduction,
          rerunArgs: ['--to', 'production', '--no-advance-ref'],
        }),
        fix('db update', 'dataLoss', 'database', {
          ...toProduction,
          rerunArgs: ['--to', 'production', '--advance-ref', 'staging'],
          refToAdvance: 'staging',
        }),
      ]).toEqual([
        [
          chooseAction(
            `${lossForbidden} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise put back in the contract source what these operations remove; then run \`{bin} contract emit\`; then run \`{bin} db update --no-advance-ref --db <url>\`. That run goes to the emitted contract, not to the one \`production\` names. \`production\` still names the contract the refused run was going to. To also point it at the emitted contract, replace \`--no-advance-ref\` with \`--advance-ref production\` in that run.`,
          ),
        ],
        [
          chooseAction(
            `${lossForbidden} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise put back in the contract source what these operations remove; then run \`{bin} contract emit\`; then run \`{bin} db update --advance-ref staging --db <url>\`. That run goes to the emitted contract, not to the one \`production\` names. \`production\` still names the contract the refused run was going to. To also point it at the emitted contract, replace \`--advance-ref staging\` with \`--advance-ref production\` in that run.`,
          ),
        ],
      ]);
    });

    it("refused by the database's own policy with --to a migration, runs to the emitted contract and offers no ref set", () => {
      expect(
        fix('db update', 'dataLoss', 'database', {
          ...invocation,
          rerunArgs: ['--to', '20261118T0900_drop_legacy'],
          targetArgument: '20261118T0900_drop_legacy',
        }),
      ).toEqual([
        chooseAction(
          `${lossForbidden} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise put back in the contract source what these operations remove; then run \`{bin} contract emit\`; then run \`{bin} db update --db <url>\`. That run goes to the emitted contract, not to the one \`--to 20261118T0900_drop_legacy\` names.`,
        ),
      ]);
    });

    it('on migration plan --to a ref whose policy refuses, says to run without --to and without the --delete statements, and what becomes of the ref', () => {
      expect(
        fix('migration plan', 'dataLoss', 'ref', {
          ...toProduction,
          statementArgs: ['--delete user.legacy_name'],
        }),
      ).toEqual([
        chooseAction(
          `production declares a data protection policy that forbids losing data, so these operations cannot run on the database it describes. If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise put back in the contract source what these operations remove; then run \`{bin} contract emit\`; then run the command again without --to and without the --delete statements. That run goes to the emitted contract, not to the one \`production\` names. ${keptRef}`,
        ),
      ]);
    });

    it('drops only the consents of the setting that refused: a --delete for data loss, not an --allow', () => {
      expect(
        fix('db update', 'dataLoss', 'database', {
          ...invocation,
          statementArgs: ['--delete user.legacy_name', '--allow post'],
        }),
      ).toEqual([
        chooseAction(
          `${lossForbidden} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise put back in the contract source what these operations remove; then run \`{bin} contract emit\`; then run \`{bin} db update --allow post --db <url>\`.`,
        ),
      ]);
    });

    it('on migration plan, says nothing of a --delete when only the access setting refused', () => {
      expect(
        fix('migration plan', 'accessWidening', 'ref', {
          ...toProduction,
          statementArgs: ['--delete user.legacy_name'],
        }),
      ).toEqual([
        chooseAction(
          `production declares a data protection policy that forbids changing who can read or write data, so these operations cannot run on the database it describes. Put the access rules back in the contract source as they were; then run \`{bin} contract emit\`; then run the command again without --to. That run goes to the emitted contract, not to the one \`production\` names. ${keptRef}`,
        ),
      ]);
    });

    it("says the re-run records none of the ref's policies, and how to record them, when the run had --permit-policy-change", () => {
      expect(
        fix('db update', 'dataLoss', 'ref', {
          ...toProduction,
          rerunArgs: ['--to', 'production', '--permit-policy-change'],
        }),
      ).toEqual([
        chooseAction(
          "production declares a data protection policy that forbids losing data, so these operations cannot run on the database it describes. If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise put back in the contract source what these operations remove; then run `{bin} contract emit`; then run `{bin} db update --db <url>`. That run goes to the emitted contract, not to the one `production` names. `production` still names the contract the refused run was going to. To also point it at the emitted contract, add `--advance-ref production` to that run. That run records none of `production`'s policies. Once `production` names the emitted contract, run `{bin} db update --to production --permit-policy-change --db <url>` to record them.",
        ),
      ]);
    });

    it('drops the consents of every refusing setting from each action when both settings refuse', () => {
      const { nextActions } = errorDataProtectionForbids({
        spaceId: 'app',
        command: 'db update',
        refusals: [
          { setting: 'dataLoss', source: { kind: 'database' }, operations: [plannedDrop] },
          { setting: 'accessWidening', source: { kind: 'database' }, operations: [plannedRls] },
        ],
        invocation: {
          ...invocation,
          statementArgs: ['--delete user.legacy_name', '--allow post', '--rename a:b'],
        },
      }).toEnvelope();
      expect(
        nextActions?.map(({ label }) =>
          [...label.matchAll(/`\{bin\} db update[^`]*`/g)].map(([run]) => run),
        ),
      ).toEqual([
        ['`{bin} db update --rename a:b --db <url>`'],
        ['`{bin} db update --rename a:b --db <url>`'],
      ]);
    });

    it('after a refused dry run, says what an apply would do to the ref and its policies', () => {
      expect(
        fix('db update', 'dataLoss', 'ref', {
          ...toProduction,
          rerunArgs: [
            '--to',
            'production',
            '--advance-ref',
            'production',
            '--permit-policy-change',
          ],
          refToAdvance: 'production',
          dryRun: true,
        }),
      ).toEqual([
        chooseAction(
          "production declares a data protection policy that forbids losing data, so these operations cannot run on the database it describes. If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise put back in the contract source what these operations remove; then run `{bin} contract emit`; then run `{bin} db update --dry-run --advance-ref production --db <url>`. Without --dry-run, that run would go to the emitted contract, not to the one `production` names. Once it succeeds, it would also move `production` to the emitted contract. That run would record none of `production`'s policies. Once `production` names the emitted contract, run `{bin} db update --to production --advance-ref production --permit-policy-change --db <url>` to record them.",
        ),
      ]);
    });

    it('keeps --dry-run in the db update re-run after a refused dry run', () => {
      expect(fix('db update', 'dataLoss', 'database', { ...invocation, dryRun: true })).toEqual([
        chooseAction(
          `${lossForbidden} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise put back in the contract source what these operations remove; then run \`{bin} contract emit\`; then run \`{bin} db update --dry-run --db <url>\`.`,
        ),
      ]);
    });

    it('prints a db update re-run without the --delete that answered the refused question', () => {
      expect(
        fix('db update', 'dataLoss', 'database', {
          ...invocation,
          statementArgs: ['--rename User.name:User.fullName', '--delete user.legacy_name'],
        }),
      ).toEqual([
        chooseAction(
          `${lossForbidden} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise put back in the contract source what these operations remove; then run \`{bin} contract emit\`; then run \`{bin} db update --rename User.name:User.fullName --db <url>\`.`,
        ),
      ]);
    });
  });
});
