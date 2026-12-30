import { describe, expect, it } from 'vitest';
import { chooseAction } from '../../src/utils/next-actions';
import { errorDataProtectionForbids } from '../../src/utils/policy-errors';
import type { CliInvocation } from '../../src/utils/printed-command';

const invocation: CliInvocation = { cwd: '/work/app', configPath: undefined, dbGiven: true };

describe('errorDataProtectionForbids', () => {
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
  const keepData = `${lossForbidden} If another database has already applied a migration listed here, keep it as it is: this database cannot run it, so report that to whoever owns the database. For a migration no database has applied, delete the migration and any later ones no database has applied; then plan again: with --rename if a model or field was only renamed, with --convert if its type changed, or after putting back in the contract source what the migration removes and running \`{bin} contract emit\`.`;
  const keepAccessBy = (rerun: string) =>
    `production declares a data protection policy that forbids changing who can read or write data, so these operations cannot run on the database it describes. Put the access rules back in the contract source as they were; then run \`{bin} contract emit\`; then ${rerun}.`;
  const keepAccessPlanned = keepAccessBy('run the command again');
  const bothChanged =
    "This database's data protection policy forbids losing data, so these operations cannot run on it. If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise put back in the contract source what these operations remove. Once you have also put the access rules back, run `{bin} contract emit`; then run `{bin} db update --db <url>`.";
  const accessChanged =
    'production declares a data protection policy that forbids changing who can read or write data, so these operations cannot run on the database it describes. Put the access rules back in the contract source as they were. Once you have also put back what the data loss operations remove, run `{bin} contract emit`; then run `{bin} db update --db <url>`.';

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
    const { dirName: _migration, ...planned } = disableRls;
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
        `${refusesLoss} ${keepApplied} For a migration no database has applied, delete the migration and any later ones no database has applied; then plan again: with --rename if a model or field was only renamed, with --convert if its type changed, or after putting back in the contract source what the migration removes and running \`{bin} contract emit\`.`,
      ],
      [
        'db migrate',
        'accessWidening',
        `${refusesAccess} ${keepApplied} For a migration no database has applied, delete the migration and any later ones no database has applied; then put the access rules back in the contract source as they were; then run \`{bin} contract emit\`; then plan again.`,
      ],
      [
        'db update',
        'dataLoss',
        `${refusesLoss} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise put back in the contract source what these operations remove; then run \`{bin} contract emit\`; then run \`{bin} db update --db <url>\`.`,
      ],
      [
        'db update',
        'accessWidening',
        `${refusesAccess} Put the access rules back in the contract source as they were; then run \`{bin} contract emit\`; then run \`{bin} db update --db <url>\`.`,
      ],
      [
        'migration plan',
        'dataLoss',
        `${refusesLoss} If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise put back in the contract source what these operations remove; then run \`{bin} contract emit\`; then run the command again.`,
      ],
      [
        'migration plan',
        'accessWidening',
        `${refusesAccess} Put the access rules back in the contract source as they were; then run \`{bin} contract emit\`; then run the command again.`,
      ],
    ] as const)('%s refused by its %s', (command, setting, recovery) => {
      const { nextActions } = errorDataProtectionForbids({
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

      expect({ nextActions }).toEqual({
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
      }).toEnvelope().nextActions,
    ).toEqual([
      chooseAction(
        `This database's data protection policy forbids changing who can read or write data, so these operations cannot run on it. If another database has already applied a migration listed here, keep it as it is: this database cannot run it, so report that to whoever owns the database. For a migration no database has applied, delete the migration and any later ones no database has applied; then put the access rules back in the contract source as they were; then run \`{bin} contract emit\`; then plan again.`,
      ),
    ]);
  });

  it.each([
    [
      'dataLoss',
      dropColumn,
      'production declares a data protection policy that forbids losing data, so these operations cannot run on the database it describes. If another database has already applied a migration listed here, keep it as it is: this database cannot run it, so report that to whoever owns the database. For a migration no database has applied, delete the migration and any later ones no database has applied; then plan again: with --rename if a model or field was only renamed, with --convert if its type changed, or after putting back in the contract source what the migration removes and running `{bin} contract emit`.',
    ],
    [
      'accessWidening',
      disableRls,
      'production declares a data protection policy that forbids changing who can read or write data, so these operations cannot run on the database it describes. If another database has already applied a migration listed here, keep it as it is: this database cannot run it, so report that to whoever owns the database. For a migration no database has applied, delete the migration and any later ones no database has applied; then put the access rules back in the contract source as they were; then run `{bin} contract emit`; then plan again.',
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
        }).toEnvelope().nextActions,
      ).toEqual([chooseAction(fix)]);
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
      dirName: '20261001T0800_audit_trim',
      operationId: 'column.audit_entry.detail.drop',
      subject: 'audit_entry.detail',
      label: 'Change the type of column "detail" of "audit_entry"',
      loss: 'typeChange',
    } as const;
    const disableAuditRls = {
      ...disableRls,
      spaceId: 'audit',
      dirName: '20261001T0800_audit_trim',
      operationId: 'rowLevelSecurity.public.audit_entry.disable',
      subject: 'audit_entry',
      label: 'Disable row-level security on "audit_entry"',
    };
    const fixOf = (
      command: 'db migrate' | 'db update',
      refusals: Parameters<typeof errorDataProtectionForbids>[0]['refusals'],
    ) =>
      errorDataProtectionForbids({ spaceId: 'app', command, refusals, invocation }).toEnvelope()
        .nextActions;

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
        ).toEqual([chooseAction(fix)]);
      },
    );

    it.each([
      [
        'db migrate',
        'dataLoss',
        dropColumn,
        dropAuditColumn,
        `${lossForbidden} ${keptApplied} For an application migration no database has applied, delete the migration and any later ones no database has applied; then plan again: with --rename if a model or field was only renamed, with --convert if its type changed, or after putting back in the contract source what the migration removes and running \`{bin} contract emit\`. ${extensionOwns}`,
      ],
      [
        'db migrate',
        'accessWidening',
        disableRls,
        disableAuditRls,
        `${accessForbidden} ${keptApplied} For an application migration no database has applied, delete the migration and any later ones no database has applied; then put the access rules back in the contract source as they were; then run \`{bin} contract emit\`; then plan again. ${extensionOwns}`,
      ],
      [
        'db update',
        'dataLoss',
        dropColumn,
        dropAuditColumn,
        `${lossForbidden} For the application's operations: if a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise put back in the contract source what these operations remove; then run \`{bin} contract emit\`; then run \`{bin} db update --db <url>\`. ${extensionOwns}`,
      ],
      [
        'db update',
        'accessWidening',
        disableRls,
        disableAuditRls,
        `${accessForbidden} For the application's operations, put the access rules back in the contract source as they were; then run \`{bin} contract emit\`; then run \`{bin} db update --db <url>\`. ${extensionOwns}`,
      ],
    ] as const)(
      'gives a %s user advice for the application and for the extension when one setting refuses both, under %s',
      (command, setting, inApp, inExtension, fix) => {
        expect(
          fixOf(command, [
            { setting, source: { kind: 'database' }, operations: [inApp, inExtension] },
          ]),
        ).toEqual([chooseAction(fix)]);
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
      ).toEqual([
        chooseAction(
          `${lossForbidden} Contract spaces "audit" and "geo" belong to extensions, so do not edit or delete their migrations; ask the extensions' authors for versions without the operations.`,
        ),
      ]);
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
      ).toEqual([
        chooseAction(
          "This database's data protection policy forbids losing data, so these operations cannot run on it. If another database has already applied a migration listed here, keep it as it is: this database cannot run it, so report that to whoever owns the database. For a migration no database has applied, delete the migration and any later ones no database has applied; then plan again: with --rename if a model or field was only renamed, with --convert if its type changed, or after putting back in the contract source what the migration removes and running `{bin} contract emit`.",
        ),
        chooseAction(
          'This database\'s data protection policy forbids changing who can read or write data, so these operations cannot run on it. Contract space "audit" belongs to an extension, so do not edit or delete its migrations; ask the extension\'s author for a version without the operation.',
        ),
      ]);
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
      nextActions: [
        { kind: 'user-choice', label: bothChanged },
        { kind: 'user-choice', label: accessChanged },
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
