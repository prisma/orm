import { describe, expect, it } from 'vitest';
import { errorDataProtectionForbids } from '../../src/utils/policy-errors';
import type { CliInvocation } from '../../src/utils/printed-command';
import { NOT_RECORDED, NOT_RECORDED_REASON, reference } from './plan-origins';

const invocation: CliInvocation = { cwd: '/work/app', configPath: undefined, dbGiven: true };

describe('errorDataProtectionForbids', () => {
  const dropColumn = {
    spaceId: 'app',
    migration: '20261118T0900_drop_legacy',
    operationId: 'column.user.legacy_name.drop',
    subject: 'user.legacy_name',
    label: 'Drop column "legacy_name" from "user"',
  };
  const disableRls = {
    spaceId: 'app',
    migration: '20261118T0900_drop_legacy',
    operationId: 'rowLevelSecurity.public.post.disable',
    subject: 'post',
    label: 'Disable row-level security on "post"',
  };
  const lossForbidden =
    "This database's data protection policy forbids losing data, so these operations cannot run on it.";
  const keepData = `${lossForbidden} If another database has already applied a migration listed here, keep it as it is: this database cannot run it, so report that to whoever owns the database. For a migration no database has applied, delete the migration and any later ones no database has applied, and plan again: with --rename if a model or field was only renamed, with --convert if its type changed, or after putting back in the contract source what the migration removes and running \`{bin} contract emit\`.`;
  const keepAccessBy = (rerun: string) =>
    `production declares a data protection policy that forbids changing who can read or write data, so these operations cannot run on the database it describes. Keep the contract's access rules as they are: put back any change to them in the contract source, run \`{bin} contract emit\`, and ${rerun}.`;
  const keepAccessPlanned = keepAccessBy('run the command again');
  const keepAccessUpdated = keepAccessBy('run `{bin} db update --db <url>`');
  const keepDataPlanned = `${lossForbidden} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise keep it in the contract source, run \`{bin} contract emit\`, and run \`{bin} db update --db <url>\`.`;

  describe('on db update and migration plan, a run with --to', () => {
    const { migration: _dropMigration, ...plannedDrop } = dropColumn;
    const { migration: _rlsMigration, ...plannedRls } = disableRls;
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
      }).toEnvelope().fix;
    const keptRef =
      "`production` keeps naming the contract the run was going to, so if it should name the emitted contract, run `{bin} migration ref set production <contract>` with the emitted contract's hash.";

    it("refused by the database's own policy, runs to the emitted contract and says what becomes of the ref --to named", () => {
      expect([
        fix('db update', 'dataLoss', 'database', toProduction),
        fix('db update', 'dataLoss', 'database', { ...toProduction, refToAdvance: 'production' }),
        fix('db update', 'accessWidening', 'database', toProduction),
      ]).toEqual([
        `${lossForbidden} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise keep it in the contract source, run \`{bin} contract emit\`, and run \`{bin} db update --db <url>\`, which goes to the emitted contract and not to the one \`production\` names; ${keptRef}`,
        `${lossForbidden} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise keep it in the contract source, run \`{bin} contract emit\`, and run \`{bin} db update --db <url>\`, which goes to the emitted contract and not to the one \`production\` names, and then moves \`production\` to the emitted contract.`,
        `This database's data protection policy forbids changing who can read or write data, so these operations cannot run on it. Keep the contract's access rules as they are: put back any change to them in the contract source, run \`{bin} contract emit\`, and run \`{bin} db update --db <url>\`, which goes to the emitted contract and not to the one \`production\` names; ${keptRef}`,
      ]);
    });

    it("refused by the database's own policy with --to a migration, runs to the emitted contract and offers no ref set", () => {
      expect(
        fix('db update', 'dataLoss', 'database', {
          ...invocation,
          rerunArgs: ['--to', '20261118T0900_drop_legacy'],
          targetArgument: '20261118T0900_drop_legacy',
        }),
      ).toBe(
        `${lossForbidden} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise keep it in the contract source, run \`{bin} contract emit\`, and run \`{bin} db update --db <url>\`, which goes to the emitted contract and not to the one \`--to 20261118T0900_drop_legacy\` names.`,
      );
    });

    it('on migration plan --to a ref whose policy refuses, says to run without --to and without the --delete statements, and what becomes of the ref', () => {
      expect(
        fix('migration plan', 'dataLoss', 'ref', {
          ...toProduction,
          statementArgs: ['--delete user.legacy_name'],
        }),
      ).toBe(
        `production declares a data protection policy that forbids losing data, so these operations cannot run on the database it describes. If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise keep it in the contract source, run \`{bin} contract emit\`, and run the command again without --to and without the --delete statements, which goes to the emitted contract and not to the one \`production\` names; ${keptRef}`,
      );
    });

    it('drops only the consents of the setting that refused: a --delete for data loss, not an --allow', () => {
      expect(
        fix('db update', 'dataLoss', 'database', {
          ...invocation,
          statementArgs: ['--delete user.legacy_name', '--allow post'],
        }),
      ).toBe(
        `${lossForbidden} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise keep it in the contract source, run \`{bin} contract emit\`, and run \`{bin} db update --allow post --db <url>\`.`,
      );
    });

    it('on migration plan, says nothing of a --delete when only the access setting refused', () => {
      expect(
        fix('migration plan', 'accessWidening', 'ref', {
          ...toProduction,
          statementArgs: ['--delete user.legacy_name'],
        }),
      ).toBe(
        `production declares a data protection policy that forbids changing who can read or write data, so these operations cannot run on the database it describes. Keep the contract's access rules as they are: put back any change to them in the contract source, run \`{bin} contract emit\`, and run the command again without --to, which goes to the emitted contract and not to the one \`production\` names; ${keptRef}`,
      );
    });

    it("says the re-run records none of the ref's policies, and how to record them, when the run had --permit-policy-change", () => {
      expect(
        fix('db update', 'dataLoss', 'ref', {
          ...toProduction,
          rerunArgs: ['--to', 'production', '--permit-policy-change'],
        }),
      ).toBe(
        "production declares a data protection policy that forbids losing data, so these operations cannot run on the database it describes. If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise keep it in the contract source, run `{bin} contract emit`, and run `{bin} db update --db <url>`, which goes to the emitted contract and not to the one `production` names; `production` keeps naming the contract the run was going to, so if it should name the emitted contract, run `{bin} migration ref set production <contract>` with the emitted contract's hash; the run records none of `production`'s policies, so once `production` names the emitted contract, run `{bin} db update --to production --permit-policy-change --db <url>` to record them.",
      );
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
      ).toBe(
        "production declares a data protection policy that forbids losing data, so these operations cannot run on the database it describes. If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise keep it in the contract source, run `{bin} contract emit`, and run `{bin} db update --dry-run --advance-ref production --db <url>`, which goes to the emitted contract and not to the one `production` names; run without --dry-run, it moves `production` to the emitted contract and records none of `production`'s policies, so once `production` names the emitted contract, run `{bin} db update --to production --advance-ref production --permit-policy-change --db <url>` to record them.",
      );
    });

    it('keeps --dry-run in the db update re-run after a refused dry run', () => {
      expect(fix('db update', 'dataLoss', 'database', { ...invocation, dryRun: true })).toBe(
        `${lossForbidden} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise keep it in the contract source, run \`{bin} contract emit\`, and run \`{bin} db update --dry-run --db <url>\`.`,
      );
    });

    it('prints a db update re-run without the --delete that answered the refused question', () => {
      expect(
        fix('db update', 'dataLoss', 'database', {
          ...invocation,
          statementArgs: ['--rename User.name:User.fullName', '--delete user.legacy_name'],
        }),
      ).toBe(
        `${lossForbidden} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise keep it in the contract source, run \`{bin} contract emit\`, and run \`{bin} db update --rename User.name:User.fullName --db <url>\`.`,
      );
    });
  });

  it('refuses a migration that loses data under data-loss-forbidden the signature records', () => {
    expect(
      errorDataProtectionForbids({
        spaceId: 'app',
        command: 'db migrate',
        refusals: [{ setting: 'dataLoss', source: { kind: 'database' }, operations: [dropColumn] }],
        invocation,
      }).toEnvelope(),
    ).toEqual({
      ok: false,
      code: 'MIGRATION.DATA_PROTECTION_FORBIDS',
      severity: 'error',
      summary: "This database's data protection policy forbids data loss",
      why: 'The database records dataLoss: data-loss-forbidden. Drop column "legacy_name" from "user" (user.legacy_name), in migration 20261118T0900_drop_legacy of contract space "app".',
      fix: keepData,
      nextActions: [{ kind: 'user-choice', label: keepData }],
      meta: {
        spaceId: 'app',
        command: 'db migrate',
        settings: [{ setting: 'dataLoss', level: 'data-loss-forbidden' }],
        operations: [{ setting: 'dataLoss', ...dropColumn }],
      },
    });
  });

  it('refuses an access change under access-widening-forbidden the ref declares, naming the ref', () => {
    const { migration: _migration, ...planned } = disableRls;
    expect(
      errorDataProtectionForbids({
        spaceId: 'app',
        command: 'migration plan',
        refusals: [
          {
            setting: 'accessWidening',
            source: { kind: 'ref', refName: 'production' },
            operations: [planned],
          },
        ],
        invocation,
      }).toEnvelope(),
    ).toEqual({
      ok: false,
      code: 'MIGRATION.DATA_PROTECTION_FORBIDS',
      severity: 'error',
      summary:
        'production declares a data protection policy that forbids changing who can read or write data',
      why: 'production declares accessWidening: access-widening-forbidden. Disable row-level security on "post" (post), in contract space "app".',
      fix: keepAccessPlanned,
      nextActions: [{ kind: 'user-choice', label: keepAccessPlanned }],
      meta: {
        spaceId: 'app',
        command: 'migration plan',
        settings: [{ setting: 'accessWidening', level: 'access-widening-forbidden' }],
        operations: [{ setting: 'accessWidening', ...planned }],
      },
    });
  });

  describe("a refusal by a ref's policy gives the command's own recovery, and never says to change what the ref declares", () => {
    const refusesLoss =
      'production declares a data protection policy that forbids losing data, so these operations cannot run on the database it describes.';
    const refusesAccess =
      'production declares a data protection policy that forbids changing who can read or write data, so these operations cannot run on the database it describes.';
    const keepApplied =
      'If another database has already applied a migration listed here, keep it as it is: this database cannot run it, so report that to whoever owns the database.';

    it.each([
      [
        'db migrate',
        'dataLoss',
        `${refusesLoss} ${keepApplied} For a migration no database has applied, delete the migration and any later ones no database has applied, and plan again: with --rename if a model or field was only renamed, with --convert if its type changed, or after putting back in the contract source what the migration removes and running \`{bin} contract emit\`.`,
      ],
      [
        'db migrate',
        'accessWidening',
        `${refusesAccess} ${keepApplied} For a migration no database has applied, delete the migration and any later ones no database has applied, put the access rules back in the contract source as they were, run \`{bin} contract emit\`, and plan again.`,
      ],
      [
        'db update',
        'dataLoss',
        `${refusesLoss} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise keep it in the contract source, run \`{bin} contract emit\`, and run \`{bin} db update --db <url>\`.`,
      ],
      [
        'db update',
        'accessWidening',
        `${refusesAccess} Keep the contract's access rules as they are: put back any change to them in the contract source, run \`{bin} contract emit\`, and run \`{bin} db update --db <url>\`.`,
      ],
      [
        'migration plan',
        'dataLoss',
        `${refusesLoss} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise keep it in the contract source, run \`{bin} contract emit\`, and run the command again.`,
      ],
      [
        'migration plan',
        'accessWidening',
        `${refusesAccess} Keep the contract's access rules as they are: put back any change to them in the contract source, run \`{bin} contract emit\`, and run the command again.`,
      ],
    ] as const)('%s refused by its %s', (command, setting, recovery) => {
      const { fix, nextActions } = errorDataProtectionForbids({
        spaceId: 'app',
        command,
        refusals: [
          {
            setting,
            source: { kind: 'ref', refName: 'production' },
            operations: [setting === 'dataLoss' ? dropColumn : disableRls],
          },
        ],
        invocation,
      }).toEnvelope();

      expect({ fix, nextActions }).toEqual({
        fix: recovery,
        nextActions: [{ kind: 'user-choice', label: recovery }],
      });
    });
  });

  it('tells a db migrate user to keep a migration another database applied, under access-widening-forbidden', () => {
    expect(
      errorDataProtectionForbids({
        spaceId: 'app',
        command: 'db migrate',
        refusals: [
          { setting: 'accessWidening', source: { kind: 'database' }, operations: [disableRls] },
        ],
        invocation,
      }).toEnvelope().fix,
    ).toBe(
      `This database's data protection policy forbids changing who can read or write data, so these operations cannot run on it. If another database has already applied a migration listed here, keep it as it is: this database cannot run it, so report that to whoever owns the database. For a migration no database has applied, delete the migration and any later ones no database has applied, put the access rules back in the contract source as they were, run \`{bin} contract emit\`, and plan again.`,
    );
  });

  it.each([
    [
      'dataLoss',
      dropColumn,
      'production declares a data protection policy that forbids losing data, so these operations cannot run on the database it describes. If another database has already applied a migration listed here, keep it as it is: this database cannot run it, so report that to whoever owns the database. For a migration no database has applied, delete the migration and any later ones no database has applied, and plan again: with --rename if a model or field was only renamed, with --convert if its type changed, or after putting back in the contract source what the migration removes and running `{bin} contract emit`.',
    ],
    [
      'accessWidening',
      disableRls,
      'production declares a data protection policy that forbids changing who can read or write data, so these operations cannot run on the database it describes. If another database has already applied a migration listed here, keep it as it is: this database cannot run it, so report that to whoever owns the database. For a migration no database has applied, delete the migration and any later ones no database has applied, put the access rules back in the contract source as they were, run `{bin} contract emit`, and plan again.',
    ],
  ] as const)(
    'tells a db migrate user what to do when a ref forbids %s',
    (setting, operation, fix) => {
      expect(
        errorDataProtectionForbids({
          spaceId: 'app',
          command: 'db migrate',
          refusals: [
            { setting, source: { kind: 'ref', refName: 'production' }, operations: [operation] },
          ],
          invocation,
        }).toEnvelope().fix,
      ).toBe(fix);
    },
  );

  describe('an operation in an extension contract space', () => {
    const extensionOwns =
      'Contract space "audit" belongs to an extension, so do not edit or delete its migrations; ask the extension\'s author for a version without the operation.';
    const accessForbidden =
      "This database's data protection policy forbids changing who can read or write data, so these operations cannot run on it.";
    const keptApplied =
      'If another database has already applied a migration listed here, keep it as it is: this database cannot run it, so report that to whoever owns the database.';
    const dropAuditColumn = {
      ...dropColumn,
      spaceId: 'audit',
      migration: '20261001T0800_audit_trim',
      operationId: 'column.audit_entry.detail.drop',
      subject: 'audit_entry.detail',
      label: 'Change the type of column "detail" of "audit_entry"',
      loss: 'typeChange',
    } as const;
    const disableAuditRls = {
      ...disableRls,
      spaceId: 'audit',
      migration: '20261001T0800_audit_trim',
      operationId: 'rowLevelSecurity.public.audit_entry.disable',
      subject: 'audit_entry',
      label: 'Disable row-level security on "audit_entry"',
    };
    const fixOf = (
      command: 'db migrate' | 'db update',
      refusals: Parameters<typeof errorDataProtectionForbids>[0]['refusals'],
    ) =>
      errorDataProtectionForbids({ spaceId: 'app', command, refusals, invocation }).toEnvelope()
        .fix;

    it.each([
      ['db migrate', 'dataLoss', dropAuditColumn, `${lossForbidden} ${extensionOwns}`],
      ['db migrate', 'accessWidening', disableAuditRls, `${accessForbidden} ${extensionOwns}`],
      ['db update', 'dataLoss', dropAuditColumn, `${lossForbidden} ${extensionOwns}`],
      ['db update', 'accessWidening', disableAuditRls, `${accessForbidden} ${extensionOwns}`],
    ] as const)(
      'tells a %s user not to change it, and gives no advice for the application, under %s',
      (command, setting, operation, fix) => {
        expect(
          fixOf(command, [{ setting, source: { kind: 'database' }, operations: [operation] }]),
        ).toBe(fix);
      },
    );

    it.each([
      [
        'db migrate',
        'dataLoss',
        dropColumn,
        dropAuditColumn,
        `${lossForbidden} ${keptApplied} For an application migration no database has applied, delete the migration and any later ones no database has applied, and plan again: with --rename if a model or field was only renamed, with --convert if its type changed, or after putting back in the contract source what the migration removes and running \`{bin} contract emit\`. ${extensionOwns}`,
      ],
      [
        'db migrate',
        'accessWidening',
        disableRls,
        disableAuditRls,
        `${accessForbidden} ${keptApplied} For an application migration no database has applied, delete the migration and any later ones no database has applied, put the access rules back in the contract source as they were, run \`{bin} contract emit\`, and plan again. ${extensionOwns}`,
      ],
      [
        'db update',
        'dataLoss',
        dropColumn,
        dropAuditColumn,
        `${lossForbidden} For the application's operations: if a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise keep it in the contract source, run \`{bin} contract emit\`, and run \`{bin} db update --db <url>\`. ${extensionOwns}`,
      ],
      [
        'db update',
        'accessWidening',
        disableRls,
        disableAuditRls,
        `${accessForbidden} For the application's operations, keep the contract's access rules as they are: put back any change to them in the contract source, run \`{bin} contract emit\`, and run \`{bin} db update --db <url>\`. ${extensionOwns}`,
      ],
    ] as const)(
      'gives a %s user advice for the application and for the extension when one setting refuses both, under %s',
      (command, setting, inApp, inExtension, fix) => {
        expect(
          fixOf(command, [
            { setting, source: { kind: 'database' }, operations: [inApp, inExtension] },
          ]),
        ).toBe(fix);
      },
    );

    it('names every extension contract space that holds a refused operation', () => {
      expect(
        fixOf('db migrate', [
          {
            setting: 'dataLoss',
            source: { kind: 'database' },
            operations: [dropAuditColumn, { ...dropAuditColumn, spaceId: 'geo' }, dropAuditColumn],
          },
        ]),
      ).toBe(
        `${lossForbidden} Contract spaces "audit" and "geo" belong to extensions, so do not edit or delete their migrations; ask the extensions' authors for versions without the operations.`,
      );
    });

    it('advises each setting by where its operations are when one refusal is in the application and the other in an extension', () => {
      expect(
        fixOf('db migrate', [
          { setting: 'dataLoss', source: { kind: 'database' }, operations: [dropColumn] },
          {
            setting: 'accessWidening',
            source: { kind: 'database' },
            operations: [disableAuditRls],
          },
        ]),
      ).toBe(`${keepData} ${accessForbidden} ${extensionOwns}`);
    });
  });

  it('reports both settings in one error when a run breaks both', () => {
    expect(
      errorDataProtectionForbids({
        spaceId: 'app',
        command: 'db update',
        refusals: [
          { setting: 'dataLoss', source: { kind: 'database' }, operations: [dropColumn] },
          {
            setting: 'accessWidening',
            source: { kind: 'ref', refName: 'production' },
            operations: [disableRls],
          },
        ],
        invocation,
      }).toEnvelope(),
    ).toEqual({
      ok: false,
      code: 'MIGRATION.DATA_PROTECTION_FORBIDS',
      severity: 'error',
      summary:
        "This database's data protection policy forbids data loss and changing who can read or write data",
      why: 'The database records dataLoss: data-loss-forbidden. Drop column "legacy_name" from "user" (user.legacy_name), in migration 20261118T0900_drop_legacy of contract space "app". production declares accessWidening: access-widening-forbidden. Disable row-level security on "post" (post), in migration 20261118T0900_drop_legacy of contract space "app".',
      fix: `${keepDataPlanned} ${keepAccessUpdated}`,
      nextActions: [
        { kind: 'user-choice', label: keepDataPlanned },
        { kind: 'user-choice', label: keepAccessUpdated },
      ],
      meta: {
        spaceId: 'app',
        command: 'db update',
        settings: [
          { setting: 'dataLoss', level: 'data-loss-forbidden' },
          { setting: 'accessWidening', level: 'access-widening-forbidden' },
        ],
        operations: [
          { setting: 'dataLoss', ...dropColumn },
          { setting: 'accessWidening', ...disableRls },
        ],
      },
    });
  });
});

describe('errorDataProtectionForbids advice', () => {
  it('advises --convert through migration plan for a type change db update refuses', () => {
    const envelope = errorDataProtectionForbids({
      spaceId: 'app',
      command: 'db update',
      refusals: [
        {
          setting: 'dataLoss',
          source: { kind: 'database' },
          operations: [
            {
              spaceId: 'app',
              operationId: 'column.user.age.type',
              subject: 'User.age',
              label: 'Change the type of column "age"',
              loss: 'typeChange',
            },
          ],
        },
      ],
      invocation: { ...invocation, configPath: 'app.config.ts' },
      migrationPlan: { from: reference('db'), to: { kind: 'default' } },
    }).toEnvelope();

    expect(envelope.nextActions).toEqual([
      {
        kind: 'user-choice',
        label:
          "This database's data protection policy forbids losing data, so these operations cannot run on it. If a model or field was only renamed, state the rename with --rename <old>:<new>. For a type change, write the conversion with `{bin} migration plan --from db --convert <field> --config app.config.ts`, run `node <migration directory>/migration.ts --config app.config.ts` for the directory it writes, and apply it with `{bin} db migrate --config app.config.ts --db <url>`. Otherwise keep it in the contract source, run `{bin} contract emit --config app.config.ts`, and run `{bin} db update --config app.config.ts --db <url>`.",
      },
    ]);
  });

  it('ends the --convert plan at the ref db update was given', () => {
    const { fix } = errorDataProtectionForbids({
      spaceId: 'app',
      command: 'db update',
      refusals: [
        {
          setting: 'dataLoss',
          source: { kind: 'ref', refName: 'production' },
          operations: [
            {
              spaceId: 'app',
              operationId: 'column.user.age.type',
              subject: 'User.age',
              label: 'Change the type of column "age"',
              loss: 'typeChange',
            },
          ],
        },
      ],
      invocation,
      migrationPlan: { from: reference('db'), to: reference('production') },
    });

    expect(fix).toContain(
      'For a type change, write the conversion with `{bin} migration plan --from db --to production --convert <field>`, run `node <migration directory>/migration.ts` for the directory it writes, and apply it with `{bin} db migrate --to production --db <url>`.',
    );
  });

  it('points a type change at the migrations on disk that already lead to the ref, and plans no second path', () => {
    const { fix } = errorDataProtectionForbids({
      spaceId: 'app',
      command: 'db update',
      refusals: [
        {
          setting: 'dataLoss',
          source: { kind: 'ref', refName: 'production' },
          operations: [
            {
              spaceId: 'app',
              operationId: 'column.user.age.type',
              subject: 'User.age',
              label: 'Change the type of column "age"',
              loss: 'typeChange',
            },
          ],
        },
      ],
      invocation: { ...invocation, rerunArgs: ['--to', 'production', '--permit-policy-change'] },
      migrationPlan: {
        from: reference('db'),
        to: reference('production'),
        migrationsToTarget: { kind: 'on-disk' },
      },
    });

    expect(fix).not.toContain('{bin} migration plan');
    expect(fix).toContain(
      'Migrations on disk already lead from the database to `production`, so a migration planned now would be a second path between the same two contracts, and `db migrate` applies only one of them. For a type change, write the conversion in the migration.ts of the one that changes the field, run that migration.ts with `node`, and apply them with `{bin} db migrate --to production --permit-policy-change --db <url>`.',
    );
  });

  it('says why a type change cannot be written as a migration when no plan can start where the database is', () => {
    const { fix } = errorDataProtectionForbids({
      spaceId: 'app',
      command: 'db update',
      refusals: [
        {
          setting: 'dataLoss',
          source: { kind: 'database' },
          operations: [
            {
              spaceId: 'app',
              operationId: 'column.user.age.type',
              subject: 'User.age',
              label: 'Change the type of column "age"',
              loss: 'typeChange',
            },
          ],
        },
      ],
      invocation,
      migrationPlan: { from: NOT_RECORDED, to: { kind: 'default' } },
    });

    expect(fix).toContain(
      `A type change cannot be written as a migration here. ${NOT_RECORDED_REASON}.`,
    );
    expect(fix).not.toContain('migration plan --');
  });

  it('says why a type change cannot be written as a migration when the database is already at the target', () => {
    const { fix } = errorDataProtectionForbids({
      spaceId: 'app',
      command: 'db update',
      refusals: [
        {
          setting: 'dataLoss',
          source: { kind: 'database' },
          operations: [
            {
              spaceId: 'app',
              operationId: 'column.user.age.type',
              subject: 'User.age',
              label: 'Change the type of column "age"',
              loss: 'typeChange',
            },
          ],
        },
      ],
      invocation,
      migrationPlan: {
        from: { kind: 'reference', reference: 'db' },
        to: { kind: 'default' },
        migrationsToTarget: { kind: 'none-needed' },
      },
    });

    expect(fix).toContain(
      'A type change cannot be written as a migration here. The database is already at the emitted contract and records every invariant it requires, so there is no migration to apply.',
    );
  });

  it.each(['db migrate', 'db update', 'migration plan'] as const)(
    'never offers --permit-policy-change, --delete or --allow from %s',
    (command) => {
      const { fix } = errorDataProtectionForbids({
        spaceId: 'app',
        command,
        refusals: [
          {
            setting: 'dataLoss',
            source: { kind: 'database' },
            operations: [{ spaceId: 'app', subject: 'User.age', label: 'x', loss: 'typeChange' }],
          },
          {
            setting: 'accessWidening',
            source: { kind: 'database' },
            operations: [{ spaceId: 'app', subject: 'User', label: 'y' }],
          },
        ],
        invocation,
      }).toEnvelope();

      expect(fix).not.toMatch(/--permit-policy-change|--delete|--allow/);
    },
  );
});
