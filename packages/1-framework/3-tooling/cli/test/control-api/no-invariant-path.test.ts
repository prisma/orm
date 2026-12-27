import type { MigrationEdge, MigrationGraph } from '@internal/migration-tools/graph';
import { unsatisfiedInvariants } from '@internal/migration-tools/migration-graph';
import { describe, expect, it } from 'vitest';
import { errorAppSpaceNoInvariantPath } from '../../src/control-api/operations/no-invariant-path';
import { chooseAction, editFileAction, runCommandAction } from '../../src/utils/next-actions';
import type { CliInvocation } from '../../src/utils/printed-command';
import { buildGraph, entry } from '../utils/graph-helpers';

const EMPTY = 'sha256:empty';
const MAIN = `sha256:${'1'.repeat(64)}`;
const BRANCH = `sha256:${'2'.repeat(64)}`;
const SIDE = `sha256:${'3'.repeat(64)}`;

const INVOCATION: CliInvocation = { cwd: '/project', configPath: undefined, dbGiven: false };
const APPLY = '{bin} db migrate --to production';

function providing(edge: MigrationEdge, ...invariants: string[]): MigrationEdge {
  return { ...edge, invariants };
}

/** main's history, a branch with its own data change, and a sibling branch that provides `side-y`. */
const merged = buildGraph([
  entry(EMPTY, MAIN, 'init'),
  providing(entry(MAIN, MAIN, 'main_a'), 'main-a'),
  entry(MAIN, BRANCH, 'add_phone'),
  providing(entry(BRANCH, BRANCH, 'branch_x'), 'branch-x'),
  entry(MAIN, SIDE, 'side'),
  providing(entry(SIDE, SIDE, 'side_y'), 'side-y'),
]);

/** The error for `required` on `graph`, from the pathfinder's account of it. */
function appSpaceError(args: {
  readonly graph: MigrationGraph;
  readonly fromHash: string;
  readonly targetHash: string;
  readonly required: readonly string[];
  readonly refName?: string;
  readonly emittedHash: string;
  readonly apply: string;
  readonly invocation: CliInvocation;
}) {
  return errorAppSpaceNoInvariantPath({
    ...args,
    spaceId: 'app',
    unsatisfied: unsatisfiedInvariants(
      args.graph,
      args.fromHash,
      args.targetHash,
      new Set(args.required),
    ),
  });
}

const RETARGETING = /retarget|ref set|move the ref|change the ref|another ref|point the ref/i;

describe('errorAppSpaceNoInvariantPath', () => {
  it('lists as missing only the ids no route provides, naming the migrations that provide them', () => {
    const error = appSpaceError({
      graph: merged,
      fromHash: MAIN,
      targetHash: BRANCH,
      required: ['side-y', 'branch-x'],
      refName: 'production',
      emittedHash: BRANCH,
      apply: APPLY,
      invocation: INVOCATION,
    });

    expect({ code: error.code, message: error.message, why: error.why, meta: error.meta }).toEqual({
      code: 'MIGRATION.NO_INVARIANT_PATH',
      message: 'No migration path to `production` provides every data change it requires',
      why: `Ref \`production\` requires data changes the database's contract signature does not record: "branch-x", "side-y". No path from the database's contract ("${MAIN}") to \`production\` ("${BRANCH}") provides "side-y". Migration side_y provides "side-y", but it is not on any such path.`,
      meta: {
        spaceId: 'app',
        fromHash: MAIN,
        targetHash: BRANCH,
        required: ['branch-x', 'side-y'],
        missing: ['side-y'],
        providedBy: [{ invariantId: 'side-y', migrations: ['side_y'] }],
        structuralPath: [
          {
            dirName: 'add_phone',
            migrationHash: 'mid_add_phone',
            from: MAIN,
            to: BRANCH,
            invariants: [],
          },
        ],
        ref: { name: 'production' },
      },
    });
  });

  it('says to add a migration on the route that provides each missing id', () => {
    const error = appSpaceError({
      graph: merged,
      fromHash: MAIN,
      targetHash: BRANCH,
      required: ['side-y'],
      refName: 'production',
      emittedHash: BRANCH,
      apply: APPLY,
      invocation: INVOCATION,
    });

    expect(error.nextActions).toEqual([
      chooseAction(
        'Write a migration from `production` to itself that provides "side-y". `db migrate` will run it, because every path to `production` ends there.',
      ),
      runCommandAction(
        'Then run this command',
        '{bin} migration new --from sha256:2222222222222222222222222222222222222222222222222222222222222222 --name side_y',
      ),
      editFileAction(
        'Then, in the new migration.ts, add a `dataTransform` with `invariantId` "side-y".',
      ),
      runCommandAction('Then run that migration.ts', 'node <migration directory>/migration.ts'),
      runCommandAction('Then run this command', '{bin} db migrate --to production'),
    ]);
  });

  it('gives a database already at the target the advice a policy refusal gives, emitting the target first when it is not the emitted contract', () => {
    const error = appSpaceError({
      graph: merged,
      fromHash: BRANCH,
      targetHash: BRANCH,
      required: ['side-y'],
      refName: 'production',
      emittedHash: SIDE,
      apply: APPLY,
      invocation: INVOCATION,
    });

    expect({ why: error.why, nextActions: error.nextActions }).toEqual({
      why: `Ref \`production\` requires data changes the database's contract signature does not record: "side-y". The database is already at \`production\` ("${BRANCH}"). Only a migration from that contract to itself can provide "side-y" now, and none does. Migration side_y provides "side-y", but it does not start and end at that contract.`,
      nextActions: [
        chooseAction(
          'Write a migration from `production` to itself that provides "side-y". `migration new` writes a migration that ends at the emitted contract, which is not `production`, so make `production` the emitted contract first. Change your contract source so it describes `production`.',
        ),
        runCommandAction('Then run this command', '{bin} contract emit'),
        runCommandAction(
          'Then run this command',
          '{bin} migration new --from sha256:2222222222222222222222222222222222222222222222222222222222222222 --name side_y',
        ),
        chooseAction('Then change your contract source back.'),
        runCommandAction(
          'Then run this command again, because `db update` and `migration plan` use the emitted contract',
          '{bin} contract emit',
        ),
        editFileAction(
          'Then, in the new migration.ts, add a `dataTransform` with `invariantId` "side-y".',
        ),
        runCommandAction('Then run that migration.ts', 'node <migration directory>/migration.ts'),
        runCommandAction('Then run this command', '{bin} db migrate --to production'),
      ],
    });
  });

  it('names each id when every one is on some route but no one route provides them all', () => {
    const forked = buildGraph([
      entry(EMPTY, MAIN, 'init'),
      providing(entry(MAIN, SIDE, 'left'), 'left-x'),
      providing(entry(MAIN, BRANCH, 'right'), 'right-y'),
      entry(SIDE, BRANCH, 'join'),
    ]);

    const error = appSpaceError({
      graph: forked,
      fromHash: MAIN,
      targetHash: BRANCH,
      required: ['left-x', 'right-y'],
      emittedHash: BRANCH,
      apply: '{bin} db migrate',
      invocation: INVOCATION,
    });

    expect({ why: error.why, meta: error.meta }).toMatchObject({
      why: `The target requires data changes the database's contract signature does not record: "left-x", "right-y". Each one is on some path from the database's contract ("${MAIN}") to the target "${BRANCH}", but no single path has them all. The path \`db migrate\` takes is missing "left-x". Migration left provides "left-x", on another path.`,
      meta: {
        missing: [],
        providedBy: [{ invariantId: 'left-x', migrations: ['left'] }],
      },
    });
    expect(error.nextActions).toEqual([
      chooseAction(
        'Write a migration from "sha256:2222222222222222222222222222222222222222222222222222222222222222" to itself that provides "left-x". `db migrate` will run it, because every path to "sha256:2222222222222222222222222222222222222222222222222222222222222222" ends there.',
      ),
      runCommandAction(
        'Then run this command',
        '{bin} migration new --from sha256:2222222222222222222222222222222222222222222222222222222222222222 --name left_x',
      ),
      editFileAction(
        'Then, in the new migration.ts, add a `dataTransform` with `invariantId` "left-x".',
      ),
      runCommandAction('Then run that migration.ts', 'node <migration directory>/migration.ts'),
      runCommandAction('Then run this command', '{bin} db migrate'),
    ]);
  });

  it('asks for every id the route db migrate takes lacks when no one route provides the ids some route provides', () => {
    const LEFT = `sha256:${'4'.repeat(64)}`;
    const graph = buildGraph([
      entry(EMPTY, MAIN, 'init'),
      providing(entry(MAIN, BRANCH, 'direct'), 'c'),
      providing(entry(MAIN, LEFT, 'left'), 'b'),
      entry(LEFT, BRANCH, 'left_close'),
      providing(entry(MAIN, SIDE, 'side'), 'a'),
    ]);

    const error = appSpaceError({
      graph,
      fromHash: MAIN,
      targetHash: BRANCH,
      required: ['a', 'b', 'c'],
      refName: 'production',
      emittedHash: BRANCH,
      apply: APPLY,
      invocation: INVOCATION,
    });

    expect({
      missing: error.meta?.['missing'],
      why: error.why,
      nextActions: error.nextActions,
    }).toEqual({
      missing: ['a'],
      why: `Ref \`production\` requires data changes the database's contract signature does not record: "a", "b", "c". No path from the database's contract ("${MAIN}") to \`production\` ("${BRANCH}") provides "a". Migration side provides "a", but it is not on any such path. The path \`db migrate\` takes is also missing "b". Migration left provides "b", on another path.`,
      nextActions: [
        chooseAction(
          'Write a migration from `production` to itself that provides "a" and "b". `db migrate` will run it, because every path to `production` ends there.',
        ),
        runCommandAction(
          'Then run this command',
          '{bin} migration new --from sha256:2222222222222222222222222222222222222222222222222222222222222222 --name a_b',
        ),
        editFileAction(
          'Then, in the new migration.ts, add one `dataTransform` for each of "a" and "b", with that name as its `invariantId`.',
        ),
        runCommandAction('Then run that migration.ts', 'node <migration directory>/migration.ts'),
        runCommandAction('Then run this command', '{bin} db migrate --to production'),
      ],
    });
  });

  it('never suggests retargeting or changing the ref', () => {
    const errors = [
      { fromHash: MAIN, emittedHash: BRANCH },
      { fromHash: BRANCH, emittedHash: BRANCH },
      { fromHash: BRANCH, emittedHash: SIDE },
    ].map(({ fromHash, emittedHash }) =>
      appSpaceError({
        graph: merged,
        fromHash,
        targetHash: BRANCH,
        required: ['side-y'],
        refName: 'production',
        emittedHash,
        apply: APPLY,
        invocation: INVOCATION,
      }),
    );

    for (const error of errors) {
      expect(JSON.stringify(error.toEnvelope())).not.toMatch(RETARGETING);
    }
  });
});
