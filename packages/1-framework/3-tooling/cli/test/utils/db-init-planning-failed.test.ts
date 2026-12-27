import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dbInitPlanningFailedError } from '../../src/utils/db-init-failure';

const cannotBePlanned = {
  kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
  summary: 'Column "user"."age" changes type',
  why: 'Use `migration new` to author a custom migration for this change.',
};
const refused = (refusedOperationClass: 'widening' | 'destructive' | 'data') => ({
  kind: 'MIGRATION.POLICY_VIOLATION',
  summary: `${refusedOperationClass} operation disallowed`,
  why: `Policy does not allow '${refusedOperationClass}' operations`,
  refusedOperationClass,
});
const reservedName = {
  kind: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
  summary: 'Namespace "prisma" is reserved',
  why: 'Rename the namespace in the contract source.',
};

const matchDatabase = (conflicts: string) =>
  `\`db init\` only adds what the database lacks. Change the contract source to match what the database has or allows for each ${conflicts}; then run \`{bin} contract emit\`; then run \`{bin} db init\` again`;

describe('dbInitPlanningFailedError', () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), 'db-init-failure-'));
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  const context = (canInferContract = false) => ({
    invocation: { cwd, configPath: undefined, dbGiven: false },
    canInferContract,
    targetId: 'postgres',
  });

  it.each([
    ['a widening operation', [refused('widening')]],
    ['a destructive operation', [refused('destructive')]],
    ['a data operation', [refused('destructive'), refused('data')]],
    ['a change the planner cannot make', [cannotBePlanned]],
  ])('says to change the contract to match the database, for %s', (_, conflicts) => {
    const error = dbInitPlanningFailedError(conflicts, context());

    expect({ code: error.code, fix: error.fix, nextActions: error.nextActions }).toEqual({
      code: 'MIGRATION.PLANNING_FAILED',
      fix: `${matchDatabase('conflict listed')}.`,
      nextActions: [{ kind: 'edit-file', label: matchDatabase('conflict listed') }],
    });
  });

  it('names contract infer, writing to a new file, when it can read the database', () => {
    const error = dbInitPlanningFailedError([refused('widening')], context(true));

    expect(error.nextActions).toEqual([
      { kind: 'edit-file', label: matchDatabase('conflict listed') },
      {
        kind: 'run-command',
        label:
          'To see what the database has, write a contract from it to database-contract.psl, and copy from there what your contract source needs to match',
        command: '{bin} contract infer --output database-contract.psl',
      },
    ]);
  });

  it('names a file that does not exist yet', () => {
    writeFileSync(join(cwd, 'database-contract.psl'), '');
    writeFileSync(join(cwd, 'database-contract-2.psl'), '');

    expect(
      dbInitPlanningFailedError([refused('widening')], context(true)).nextActions?.[1],
    ).toMatchObject({ command: '{bin} contract infer --output database-contract-3.psl' });
  });

  it('repeats --db, --config and the ref flags of the run', () => {
    const error = dbInitPlanningFailedError([refused('widening')], {
      ...context(true),
      invocation: {
        cwd,
        configPath: 'app/prisma.config.ts',
        dbGiven: true,
        rerunArgs: ['--advance-ref', 'staging'],
      },
    });

    expect(error.nextActions).toMatchObject([
      {
        label: expect.stringContaining(
          'then run `{bin} contract emit --config app/prisma.config.ts`; then run `{bin} db init --advance-ref staging --config app/prisma.config.ts --db <url>` again',
        ),
      },
      {
        command:
          '{bin} contract infer --output database-contract.psl --config app/prisma.config.ts --db <url>',
      },
    ]);
  });

  it('keeps the advice of a conflict that says itself what to change in the contract, beside the others', () => {
    const error = dbInitPlanningFailedError([reservedName, refused('widening')], context());

    expect({ fix: error.fix, nextActions: error.nextActions }).toEqual({
      fix: `${reservedName.why}\n${matchDatabase('other conflict listed')}.`,
      nextActions: [
        { kind: 'user-choice', label: reservedName.why },
        { kind: 'edit-file', label: matchDatabase('other conflict listed') },
      ],
    });
  });

  it('keeps the planning failure as it is when no conflict is with the database', () => {
    const error = dbInitPlanningFailedError([reservedName], context(true));

    expect({ code: error.code, why: error.why, fix: error.fix }).toEqual({
      code: 'MIGRATION.PLANNING_FAILED',
      why: reservedName.summary,
      fix: reservedName.why,
    });
  });

  it('is a bug in the target, which it names, when a conflict kind is not a code', () => {
    expect(() =>
      dbInitPlanningFailedError([{ kind: 'policy-violation', summary: 'refused' }], context()),
    ).toThrow(
      expect.objectContaining({
        name: 'InvariantError',
        message: expect.stringMatching(/"postgres" target.*"policy-violation"/),
      }),
    );
  });
});
