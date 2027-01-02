import { asNamespaceId } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import {
  dbUpdateKeepDataEditAdvice,
  dbUpdateStorageDropAdvice,
  migrationPlanKeepDataEditAdvice,
} from '../../src/utils/keep-data-edit-advice';
import { NOT_RECORDED_REASON, originOf, reference, toEmitted } from './plan-origins';

const member = (name: string, enumName = 'Status', namespace = 'app') => ({
  subject: {
    kind: 'enumValue' as const,
    namespaceId: asNamespaceId(namespace),
    enum: enumName,
    member: name,
  },
  text: `${enumName}.${name}`,
  edits: [],
});
const ARCHIVED = member('ARCHIVED');
const ACTIVE = member('ACTIVE');

const PROJECT = { cwd: '/work/app', configPath: undefined, dbGiven: false };
const WITH_STATEMENTS = {
  ...PROJECT,
  statementArgs: ['--rename Status.OLD:Status.STALE', '--delete Status.ARCHIVED'],
};
const edits = [
  {
    remove: 'this.removeStoredValue({ column: "status" })',
    replaceWith: 'this.replaceStoredValue({ column: "status" })',
  },
  {
    remove: 'this.removeStoredValue({ column: "tags" })',
    replaceWith: 'this.replaceStoredValue({ column: "tags" })',
  },
];
const EDITED = { ...ARCHIVED, edits };
const EDITS_TEXT =
  'replace this.removeStoredValue({ column: "status" }) with this.replaceStoredValue({ column: "status" }), and replace this.removeStoredValue({ column: "tags" }) with this.replaceStoredValue({ column: "tags" })';

describe('the advice that keeps the data of a removed member from the edits the target gives', () => {
  it('under migration plan, names every edit to make and the command that runs the file', () => {
    expect(migrationPlanKeepDataEditAdvice(PROJECT)(EDITED, [EDITED])).toEqual({
      lead: undefined,
      ways: [
        `To keep that data, answer with --delete Status.ARCHIVED; then, in the migration.ts this command writes, ${EDITS_TEXT}; then run that migration.ts with \`node <migration directory>/migration.ts\`; then run \`{bin} db migrate\`.`,
      ],
    });
  });

  it('under db update --to a ref, plans the change to that ref and applies to it', () => {
    const [way] = dbUpdateKeepDataEditAdvice(PROJECT, {
      from: originOf('sha256:0123'),
      to: reference('production'),
    })(EDITED, [EDITED]).ways;

    expect(way).toEqual(
      `To keep it, plan the change with \`{bin} migration plan --from sha256:0123 --to production --delete Status.ARCHIVED\`; then, in the migration.ts that plan writes, ${EDITS_TEXT}; then run the migration.ts that plan writes with \`node <migration directory>/migration.ts\`; then run \`{bin} db migrate --to production\`.`,
    );
  });

  it('under db update, leads with planning the change from the database contract, with the run statements', () => {
    expect(
      dbUpdateKeepDataEditAdvice(WITH_STATEMENTS, toEmitted(originOf('sha256:0123')))(EDITED, [
        EDITED,
      ]),
    ).toEqual({
      lead: 'db update cannot keep that data in one run, and --delete Status.ARCHIVED removes it.',
      ways: [
        `To keep it, plan the change with \`{bin} migration plan --from sha256:0123 --rename Status.OLD:Status.STALE --delete Status.ARCHIVED\`; then, in the migration.ts that plan writes, ${EDITS_TEXT}; then run the migration.ts that plan writes with \`node <migration directory>/migration.ts\`; then run \`{bin} db migrate\`.`,
      ],
    });
  });

  it('under db update with no migration at the database contract, says no migration can keep the data', () => {
    expect(
      dbUpdateKeepDataEditAdvice(PROJECT, toEmitted(originOf(undefined)))(EDITED, [EDITED]),
    ).toEqual({
      lead: 'db update cannot keep that data in one run, and --delete Status.ARCHIVED removes it.',
      ways: [`No migration can be planned to keep it. ${NOT_RECORDED_REASON}.`],
    });
  });

  it('with no edit to make, gives no way to keep the data on either command', () => {
    expect({
      dbUpdate: dbUpdateKeepDataEditAdvice(PROJECT, toEmitted(originOf('sha256:0123')))(ARCHIVED, [
        ARCHIVED,
      ]),
      migrationPlan: migrationPlanKeepDataEditAdvice(PROJECT)(ARCHIVED, [ARCHIVED]),
    }).toEqual({
      dbUpdate: {
        lead: 'db update cannot keep that data in one run, and --delete Status.ARCHIVED removes it.',
        ways: [],
      },
      migrationPlan: { lead: undefined, ways: [] },
    });
  });
});

describe('the plan db update advises for kept members of several enums', () => {
  const lowEdit = { remove: 'removeStoredValue(low)', replaceWith: 'replaceStoredValue(low)' };
  const archivedEdit = {
    remove: 'removeStoredValue(archived)',
    replaceWith: 'replaceStoredValue(archived)',
  };

  it('answers with --delete only the members whose edits it gives, and gives the edits of each', () => {
    const archived = { ...ARCHIVED, edits: [archivedEdit] };
    const low = { ...member('LOW', 'Priority'), edits: [lowEdit] };
    const kept = [archived, { ...ACTIVE, edits: [] }, low];

    expect(
      dbUpdateKeepDataEditAdvice(PROJECT, toEmitted(originOf('sha256:0123')))(archived, kept)
        .ways[0],
    ).toBe(
      'To keep it, plan the change with `{bin} migration plan --from sha256:0123 --delete Status.ARCHIVED --delete Priority.LOW`; then, in the migration.ts that plan writes, replace removeStoredValue(archived) with replaceStoredValue(archived), and replace removeStoredValue(low) with replaceStoredValue(low); then run the migration.ts that plan writes with `node <migration directory>/migration.ts`; then run `{bin} db migrate`.',
    );
  });
});

describe('what db update says of a drop of what no model of the origin contract stores', () => {
  const HOLDS =
    'What no model of the origin contract stores can belong to another program, or hold the data of a model or field whose stored name has changed. Look at what is in it, and copy what you need before you use --delete.';
  const from = originOf('sha256:0123');
  const keep = (...args: Parameters<typeof dbUpdateStorageDropAdvice>) => {
    const [holds, ...ways] = dbUpdateStorageDropAdvice(...args);
    expect(holds).toBe(HOLDS);
    return ways;
  };

  it('gives the migration that leaves it, against the database and config of the run', () => {
    expect(
      keep({ ...PROJECT, configPath: 'other.config.ts', dbGiven: true }, toEmitted(from)),
    ).toEqual([
      'If the contract that the database is signed with does not declare it, a migration leaves it where it is: instead of db update, run `prisma migration plan --from sha256:0123 --config other.config.ts`, and then `prisma db migrate --config other.config.ts --db <url>`.',
    ]);
  });

  it('repeats the renames of the run, and not its deletes, which the migration has no question for', () => {
    expect(
      keep(
        { ...PROJECT, statementArgs: ['--rename User:Person', '--delete audit_log'] },
        toEmitted(from),
      ),
    ).toEqual([
      'If the contract that the database is signed with does not declare it, a migration leaves it where it is: instead of db update, run `prisma migration plan --from sha256:0123 --rename User:Person`, and then `prisma db migrate`.',
    ]);
  });

  it('applies the migrations on disk that already lead to the contract', () => {
    expect(keep(PROJECT, { ...toEmitted(from), migrationsToTarget: { kind: 'on-disk' } })).toEqual([
      'If the contract that the database is signed with does not declare it, a migration leaves it where it is: instead of db update, run `prisma db migrate`, which applies the migrations on disk that lead to the contract.',
    ]);
  });

  it('says to leave db update out where the database is already at the contract', () => {
    expect(
      keep(PROJECT, { ...toEmitted(from), migrationsToTarget: { kind: 'none-needed' } }),
    ).toEqual([
      'To keep it where it is, do not run db update now: the database is already signed with the contract this run goes to.',
    ]);
  });

  it('says why no migration starts where the database is, and where to read on', () => {
    expect(keep(PROJECT, toEmitted({ kind: 'none', reason: NOT_RECORDED_REASON }))).toEqual([
      `If the contract that the database is signed with does not declare it, a migration leaves it where it is, but none can start from this database yet: ${NOT_RECORDED_REASON}. The error reference says how to get there, under CLI.CONSENT_REQUIRED.`,
    ]);
  });
});
