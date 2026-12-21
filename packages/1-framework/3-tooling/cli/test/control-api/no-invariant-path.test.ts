import type { MigrationEdge, MigrationGraph } from '@internal/migration-tools/graph';
import { unsatisfiedInvariants } from '@internal/migration-tools/migration-graph';
import { describe, expect, it } from 'vitest';
import { errorAppSpaceNoInvariantPath } from '../../src/control-api/operations/no-invariant-path';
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
      message: 'No route to the target provides the data changes it requires',
      why: `Ref "production" requires data changes the database has not had: "branch-x", "side-y". No route from the database's contract "${MAIN}" to the target "${BRANCH}" provides "side-y". Migration side_y provides "side-y" but is on no route from the database's contract to the target.`,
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

    expect(error.fix).toBe(
      `Add a migration on a route from the database's contract to the target that runs a \`dataTransform\` with \`invariantId\` "side-y". A migration from the target's contract to itself is on every such route. Write a migration from that contract to itself with \`{bin} migration new --from ${BRANCH} --name side_y\`; then add to its migration.ts a \`dataTransform\` with \`invariantId\` "side-y"; then run that migration.ts with \`node <migration directory>/migration.ts\`; then run \`${APPLY}\``,
    );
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

    expect({ why: error.why, fix: error.fix }).toEqual({
      why: `Ref "production" requires data changes the database has not had: "side-y". The database is at the target's contract "${BRANCH}", and no migration from that contract to itself provides "side-y". Migration side_y provides "side-y" but does not go from that contract to itself.`,
      fix: `The database is already at the target's contract, so the migration goes from that contract to itself. Change your contract source so it describes \`production\`; then run \`{bin} contract emit\`; then write a migration from that contract to itself with \`{bin} migration new --from ${BRANCH} --name side_y\`. Then change your contract source back; then run \`{bin} contract emit\` again, because \`db update\` and \`migration plan\` target the emitted contract. Then add to the new migration's migration.ts a \`dataTransform\` with \`invariantId\` "side-y"; then run that migration.ts with \`node <migration directory>/migration.ts\`; then run \`${APPLY}\``,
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
      why: `The target requires data changes the database has not had: "left-x", "right-y". Each is on some route from the database's contract "${MAIN}" to the target "${BRANCH}", but no one route provides all of them. Migration left provides "left-x", on a route other than the one \`db migrate\` takes.`,
      meta: {
        missing: [],
        providedBy: [{ invariantId: 'left-x', migrations: ['left'] }],
      },
    });
    expect(error.fix).toContain('a `dataTransform` with `invariantId` "left-x"');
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
      fix: error.fix,
    }).toEqual({
      missing: ['a'],
      why: `Ref "production" requires data changes the database has not had: "a", "b", "c". No route from the database's contract "${MAIN}" to the target "${BRANCH}" provides "a". Migration side provides "a" but is on no route from the database's contract to the target. Migration left provides "b", on a route other than the one \`db migrate\` takes.`,
      fix: `Add a migration on a route from the database's contract to the target that runs a \`dataTransform\` for each of the invariants "a", "b", with that invariant as its \`invariantId\`. A migration from the target's contract to itself is on every such route. Write a migration from that contract to itself with \`{bin} migration new --from ${BRANCH} --name a_b\`; then add to its migration.ts a \`dataTransform\` for each of the invariants "a", "b", with that invariant as its \`invariantId\`; then run that migration.ts with \`node <migration directory>/migration.ts\`; then run \`${APPLY}\``,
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
