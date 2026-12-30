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

const matchDatabase =
  '`db init` only adds what the database lacks. Change the contract source to match what the database has or allows, wherever the two conflict, such as in the type of a field or the name of an index';
const emitLabel = 'Once the contract source matches the database, emit the contract';
const rerunLabel = 'Once the changed contract is emitted, run `db init` again';
const changeContract = { kind: 'edit-file', label: matchDatabase };
const emitAndRerun = [
  { kind: 'run-command', label: emitLabel, command: '{bin} contract emit' },
  { kind: 'run-command', label: rerunLabel, command: '{bin} db init' },
];
const matchDatabaseText = `${matchDatabase}. ${emitLabel}. ${rerunLabel}.`;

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
      fix: matchDatabaseText,
      nextActions: [changeContract, ...emitAndRerun],
    });
  });

  it('names contract infer, writing to a new file, when it can read the database', () => {
    const error = dbInitPlanningFailedError([refused('widening')], context(true));

    expect(error.nextActions).toEqual([
      changeContract,
      {
        kind: 'run-command',
        label:
          'To see what the database has, write a contract from it to database-contract.psl, copy from there what your contract source needs to match, and delete database-contract.psl before you emit the contract',
        command: '{bin} contract infer --output database-contract.psl',
      },
      ...emitAndRerun,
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

    expect(error.nextActions?.map(({ command }) => command)).toEqual([
      undefined,
      '{bin} contract infer --output database-contract.psl --config app/prisma.config.ts --db <url>',
      '{bin} contract emit --config app/prisma.config.ts',
      '{bin} db init --advance-ref staging --config app/prisma.config.ts --db <url>',
    ]);
  });

  it('keeps the advice of a conflict that says itself what to change in the contract, beside the others', () => {
    const error = dbInitPlanningFailedError([reservedName, refused('widening')], context());

    expect({ fix: error.fix, nextActions: error.nextActions }).toEqual({
      fix: `${reservedName.why}\n${matchDatabaseText}`,
      nextActions: [
        { kind: 'user-choice', label: reservedName.why },
        changeContract,
        ...emitAndRerun,
      ],
    });
  });

  it("gives a conflict with the database a why of its own in place of the planner's, and keeps the others", () => {
    const why =
      '`db init` only adds what the database lacks, so the contract has to match what the database has.';

    const error = dbInitPlanningFailedError(
      [reservedName, refused('widening'), cannotBePlanned],
      context(),
    );

    expect(error.meta).toEqual({
      conflicts: [reservedName, { ...refused('widening'), why }, { ...cannotBePlanned, why }],
    });
  });

  it("gives a conflict's own advice as the only step when none is with the database", () => {
    const error = dbInitPlanningFailedError([reservedName], context(true));

    expect({
      code: error.code,
      why: error.why,
      fix: error.fix,
      nextActions: error.nextActions,
      meta: error.meta,
    }).toEqual({
      code: 'MIGRATION.PLANNING_FAILED',
      why: reservedName.summary,
      fix: reservedName.why,
      nextActions: [{ kind: 'user-choice', label: reservedName.why }],
      meta: { conflicts: [reservedName] },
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
