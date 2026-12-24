import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { describe, expect, it } from 'vitest';
import {
  hasMigrationPath,
  hasPassed,
  migrationsToTarget,
} from '../../src/control-api/operations/graph-queries';
import { buildGraph, entry } from '../utils/graph-helpers';

const HASH_A = `${'a'.repeat(64)}`;
const HASH_B = `${'b'.repeat(64)}`;

const graph = buildGraph([entry(EMPTY_CONTRACT_HASH, HASH_A, 'm1'), entry(HASH_A, HASH_B, 'm2')]);

describe('hasMigrationPath', () => {
  it('reports true when the graph contains a forward path', () => {
    expect(hasMigrationPath(graph, HASH_A, HASH_B)).toBe(true);
  });

  it('reports false when no path exists', () => {
    expect(hasMigrationPath(graph, HASH_B, HASH_A)).toBe(false);
  });
});

describe('hasPassed', () => {
  const HASH_C = 'c'.repeat(64);
  const HASH_D = 'd'.repeat(64);
  const initial = entry(EMPTY_CONTRACT_HASH, HASH_A, 'm1');
  const aToB = entry(HASH_A, HASH_B, 'm2');
  const aToC = entry(HASH_A, HASH_C, 'm3');
  const bToA = entry(HASH_B, HASH_A, 'm4');
  const bToD = entry(HASH_B, HASH_D, 'm5');
  const cToD = entry(HASH_C, HASH_D, 'm6');
  const split = [aToB, aToC];

  it.each([
    {
      when: 'migrations lead only from the target to it',
      at: HASH_B,
      target: HASH_A,
      history: split,
      passed: true,
    },
    { when: 'the target is ahead', at: HASH_A, target: HASH_B, history: split, passed: false },
    { when: 'it is at the target', at: HASH_A, target: HASH_A, history: split, passed: false },
    { when: 'two branches split them', at: HASH_B, target: HASH_C, history: split, passed: false },
    {
      when: 'the branches join again at it',
      at: HASH_D,
      target: HASH_B,
      history: [...split, bToD, cToD],
      passed: true,
    },
    {
      when: 'the target is the empty contract',
      at: HASH_B,
      target: EMPTY_CONTRACT_HASH,
      history: split,
      passed: false,
    },
    {
      when: 'a rollback leads back',
      at: HASH_B,
      target: HASH_A,
      history: [...split, bToA],
      passed: false,
    },
    {
      when: 'it left the target by a rollback and then took another branch',
      at: HASH_C,
      target: HASH_B,
      history: [...split, bToA],
      passed: true,
    },
  ])('is $passed for a database when $when', ({ at, target, history, passed }) => {
    expect(hasPassed(buildGraph([initial, ...history]), at, target)).toBe(passed);
  });
});

describe('migrationsToTarget', () => {
  const signature = (storageHash: string, invariants: readonly string[] = []) => ({
    storageHash,
    invariants,
  });
  const withInvariant = buildGraph([
    entry(EMPTY_CONTRACT_HASH, HASH_A, 'm1'),
    { ...entry(HASH_A, HASH_B, 'm2'), invariants: ['backfill-email'] },
  ]);

  it('is on-disk when a migration path leads from the signature to the target', () => {
    expect(
      migrationsToTarget({ graph }, signature(HASH_A), { hash: HASH_B, invariants: [] }),
    ).toEqual({ kind: 'on-disk' });
  });

  it('starts a database with no signature at the empty contract', () => {
    expect(migrationsToTarget({ graph }, undefined, { hash: HASH_B, invariants: [] })).toEqual({
      kind: 'on-disk',
    });
  });

  it('needs none when the database is already at the target, where db migrate does nothing', () => {
    expect(
      migrationsToTarget({ graph }, signature(HASH_B), { hash: HASH_B, invariants: [] }),
    ).toEqual({ kind: 'none-needed' });
  });

  it('is on-disk when the database is at the target and a migration that keeps the contract provides an invariant it lacks', () => {
    const seeds = buildGraph([
      entry(EMPTY_CONTRACT_HASH, HASH_B, 'm1'),
      { ...entry(HASH_B, HASH_B, 'm2'), invariants: ['seeded'] },
    ]);
    expect(
      migrationsToTarget({ graph: seeds }, signature(HASH_B), {
        hash: HASH_B,
        invariants: ['seeded'],
      }),
    ).toEqual({ kind: 'on-disk' });
  });

  it('names the invariants no migration provides when the database is at the target', () => {
    expect(
      migrationsToTarget({ graph }, signature(HASH_B), {
        hash: HASH_B,
        invariants: ['seeded', 'indexed'],
      }),
    ).toMatchObject({
      kind: 'at-target-missing-invariants',
      missingInvariants: ['indexed', 'seeded'],
    });
  });

  it('names the --from of migration new when a migration ends at the target, and says to emit the target first unless it is the emitted contract', () => {
    const target = { hash: HASH_B, invariants: ['seeded'] };
    expect(
      [HASH_B, HASH_A, undefined].map((emittedHash) =>
        migrationsToTarget(
          { graph, ...(emittedHash === undefined ? {} : { emittedHash }) },
          signature(HASH_B),
          target,
        ),
      ),
    ).toEqual([
      {
        kind: 'at-target-missing-invariants',
        missingInvariants: ['seeded'],
        newMigration: { from: HASH_B, emitFirst: false },
      },
      {
        kind: 'at-target-missing-invariants',
        missingInvariants: ['seeded'],
        newMigration: { from: HASH_B, emitFirst: true },
      },
      {
        kind: 'at-target-missing-invariants',
        missingInvariants: ['seeded'],
        newMigration: { from: HASH_B, emitFirst: true },
      },
    ]);
  });

  it('names the --from of migration new at a contract a migration only starts from, and none at a contract no migration starts or ends at', () => {
    const startsAtB = buildGraph([entry(HASH_B, HASH_A, 'down')]);
    const target = { hash: HASH_B, invariants: ['seeded'] };
    expect(
      [startsAtB, buildGraph([])].map((each) =>
        migrationsToTarget({ graph: each, emittedHash: HASH_B }, signature(HASH_B), target),
      ),
    ).toEqual([
      {
        kind: 'at-target-missing-invariants',
        missingInvariants: ['seeded'],
        newMigration: { from: HASH_B, emitFirst: false },
      },
      { kind: 'at-target-missing-invariants', missingInvariants: ['seeded'] },
    ]);
  });

  it('is not on disk when no path from elsewhere provides an invariant the target requires', () => {
    expect(
      migrationsToTarget({ graph }, signature(HASH_A), {
        hash: HASH_B,
        invariants: ['backfill-email'],
      }),
    ).toEqual({ kind: 'plan-needed', missingInvariants: ['backfill-email'] });
  });

  it('counts an invariant a migration on the path provides, or the signature already records', () => {
    const target = { hash: HASH_B, invariants: ['backfill-email', 'seeded'] };
    expect(
      migrationsToTarget({ graph: withInvariant }, signature(HASH_A, ['seeded']), target),
    ).toEqual({ kind: 'on-disk' });
    expect(migrationsToTarget({ graph: withInvariant }, signature(HASH_A), target)).toEqual({
      kind: 'plan-needed',
      missingInvariants: ['backfill-email', 'seeded'],
    });
  });
});
