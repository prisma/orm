import { readFileSync } from 'node:fs';
import { asNamespaceId } from '@internal/contract/types';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { migrationPlanArguments } from '../../src/control-api/operations/plan-arguments';
import {
  dbUpdateKeepDataEditAdvice,
  dbUpdateStorageDropAdvice,
  migrationPlanKeepDataEditAdvice,
} from '../../src/utils/keep-data-edit-advice';
import { buildGraph, entry } from './graph-helpers';
import { NOT_RECORDED_REASON, originOf, reference, toEmitted, UNRECORDED } from './plan-origins';

const RECORDED = 'a'.repeat(64);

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
    'No model of the origin contract stores this data. It can belong to another program, or to a model or field whose stored name has changed. Look at what is in it, and copy what you need before you delete it.';
  const from = originOf('sha256:0123');
  const keep = (
    invocation: Parameters<typeof dbUpdateStorageDropAdvice>[0],
    plan: Parameters<typeof dbUpdateStorageDropAdvice>[1],
    unapplied: readonly string[] = [],
  ) => {
    const [holds, ...ways] = dbUpdateStorageDropAdvice(invocation, plan, unapplied);
    expect(holds).toBe(HOLDS);
    return ways;
  };

  it('gives the migration that leaves it, against the database and config of the run', () => {
    expect(
      keep({ ...PROJECT, configPath: 'other.config.ts', dbGiven: true }, toEmitted(from)),
    ).toEqual([
      'To keep it where it is, use a migration instead of db update: run `prisma migration plan --from sha256:0123 --config other.config.ts`, check that the migration does not delete it, and then run `prisma db migrate --config other.config.ts --db <url>`.',
    ]);
  });

  it('repeats the renames and conversions of the run, and not its deletes, which the migration has no question for', () => {
    expect(
      keep(
        {
          ...PROJECT,
          statementArgs: ['--rename User:Person', '--convert Bug', '--delete audit_log'],
        },
        toEmitted(from),
      ),
    ).toEqual([
      'To keep it where it is, use a migration instead of db update: run `prisma migration plan --from sha256:0123 --rename User:Person --convert Bug`, check that the migration does not delete it, and then run `prisma db migrate`.',
    ]);
  });

  const SHOW_BOTH =
    'First look at the migrations on disk that the database has not applied: run `prisma migration show one` and `prisma migration show two`. If one of them drops what you want to keep, do not go on while anything uses it there, because db migrate drops it, too. That holds even if an earlier one creates something of that name.';

  it('applies the migrations on disk that already lead to the contract, after a look at each', () => {
    const onDisk = { ...toEmitted(from), migrationsToTarget: { kind: 'on-disk' } } as const;

    expect(keep({ ...PROJECT, configPath: 'other.config.ts' }, onDisk, ['one'])).toEqual([
      'To keep it where it is, use a migration instead of db update: the migrations on disk already lead to the contract. First look at the migration on disk that the database has not applied: run `prisma migration show one --config other.config.ts`. If it drops what you want to keep, do not go on while anything uses it there, because db migrate drops it, too. Then run `prisma db migrate --config other.config.ts`.',
    ]);
    expect(keep(PROJECT, onDisk, ['one', 'two'])).toEqual([
      `To keep it where it is, use a migration instead of db update: the migrations on disk already lead to the contract. ${SHOW_BOTH} Then run \`prisma db migrate\`.`,
    ]);
  });

  it('says to look at the migrations on disk that run before the planned one', () => {
    const afterUnapplied = { ...toEmitted(from), startsAfterUnapplied: true } as const;

    expect(keep(PROJECT, afterUnapplied, ['one', 'two'])).toEqual([
      `To keep it where it is, use a migration instead of db update. ${SHOW_BOTH} Then run \`prisma migration plan --from sha256:0123\`, check that the migration does not delete it, and then run \`prisma db migrate\`.`,
    ]);
    expect(
      keep({ ...PROJECT, statementArgs: ['--convert Bug'] }, afterUnapplied, ['one', 'two']),
    ).toEqual([
      expect.stringMatching(
        /^To keep it where it is, .* something of that name\. Migrations on disk .* Apply them first with `prisma db migrate --to sha256:0123`/,
      ),
    ]);
  });

  it('says to leave db update out where the database is already at the contract', () => {
    expect(
      keep(PROJECT, { ...toEmitted(from), migrationsToTarget: { kind: 'none-needed' } }),
    ).toEqual([
      "To keep it where it is, don't run db update: the database is already signed with the contract that this run goes to.",
    ]);
  });

  it('says why no migration starts where the database is, and where to read on', () => {
    expect(keep(PROJECT, toEmitted({ kind: 'none', reason: NOT_RECORDED_REASON }))).toEqual([
      `To keep it where it is, use a migration instead of db update. None can start from this database yet: ${NOT_RECORDED_REASON}. What to do first: https://www.prisma.io/docs/orm/reference/error-reference#keep-what-no-contract-declares`,
    ]);
  });

  it('adds the data changes that the target requires, without which db migrate refuses', () => {
    const migrationsToTarget = {
      kind: 'plan-needed',
      missingInvariants: ['emails-lower'],
    } as const;

    expect(keep(PROJECT, { ...toEmitted(from), migrationsToTarget })).toEqual([
      'To keep it where it is, use a migration instead of db update: run `prisma migration plan --from sha256:0123`, check that the migration does not delete it; then add to it a `dataTransform` with `invariantId` "emails-lower"; then run the migration.ts that plan writes with `node <migration directory>/migration.ts`; then run `prisma db migrate`.',
    ]);
  });

  it('links to a heading of the error reference when no migration can start yet', () => {
    const text = keep(PROJECT, toEmitted({ kind: 'none', reason: NOT_RECORDED_REASON })).join();
    const [page, fragment] = text.match(/https:\S+/)?.[0].split('#') ?? [];
    const headings = readFileSync(
      join(import.meta.dirname, '../../../../../../docs/reference/error-reference.md'),
      'utf-8',
    )
      .split('\n')
      .filter((line) => /^#+ /.test(line))
      .map((line) => line.replace(/^#+ /, '').toLowerCase().replaceAll(' ', '-'));

    expect(page).toBe('https://www.prisma.io/docs/orm/reference/error-reference');
    expect(headings.filter((heading) => heading === fragment)).toEqual([
      'keep-what-no-contract-declares',
    ]);
  });

  it('leaves the start to the user when the history has more than one end', () => {
    const ambiguous = {
      kind: 'ambiguous' as const,
      reason: 'The migration history has more than one end',
      candidates: ['first', 'second'],
    };

    expect(keep(PROJECT, toEmitted(ambiguous))).toEqual([
      'To keep it where it is, use a migration instead of db update: run `prisma migration plan --from <contract>` (The migration history has more than one end, so replace <contract> with one of `first`, `second`), check that the migration does not delete it, and then run `prisma db migrate`.',
    ]);
  });

  it('gives only the reason when no migration can end where the run goes', () => {
    expect(
      keep(
        PROJECT,
        migrationPlanArguments(
          { graph: buildGraph([entry(EMPTY_CONTRACT_HASH, RECORDED, 'initial')]), refs: {} },
          { kind: 'contract', hash: RECORDED },
          { kind: 'contract', hash: UNRECORDED },
          '{bin} db sign',
        ),
      ),
    ).toEqual([
      `No migration can be planned to keep it. No migration records contract ${UNRECORDED}, and \`migration plan --to\` ends only at a contract a migration records, a ref, or the emitted contract.`,
    ]);
  });
});
