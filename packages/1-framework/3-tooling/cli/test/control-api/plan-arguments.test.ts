import type { Contract } from '@internal/contract/types';
import type { AggregateContractSpace } from '@internal/migration-tools/aggregate-loading';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { OnDiskMigrationPackage } from '@internal/migration-tools/migration-reading';
import type { Refs } from '@internal/migration-tools/refs';
import { createAggregateContractSpace } from '@internal/migration-tools/test';
import { describe, expect, it, vi } from 'vitest';
import {
  type DatabasePosition,
  type MigrationPlanArgument,
  migrationPlanArguments,
  migrationPlanChoice,
  migrationPlanForDatabase,
  migrationPlanFromForStatements,
  migrationPlanFromRun,
  migrationPlanReplacing,
  migrationPlansFromHistoryEnds,
  migrationPlanTo,
  type PlanEnd,
  unappliedMigrationNamesOnTheWay,
} from '../../src/control-api/operations/plan-arguments';
import {
  type FromResolution,
  resolveFromForPlan,
  resolveToForPlan,
} from '../../src/control-api/operations/plan-resolution';
import { buildGraph, entry } from '../utils/graph-helpers';

const E = EMPTY_CONTRACT_HASH;
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);
const OFF_GRAPH = 'd'.repeat(64);
const UNPLANNED = 'e'.repeat(64);
const MIGRATION_DIR_RESOLUTION = { cwd: '/project', spaceMigrationsDir: '/project/migrations/app' };

let counter = 0;

function pkg(from: string, to: string): OnDiskMigrationPackage {
  counter += 1;
  const dirName = `2026010${counter}T0000_m${counter}`;
  return {
    dirName,
    dirPath: `/migrations/app/${dirName}`,
    metadata: {
      from: from === E ? null : from,
      to,
      migrationHash: `mig-${counter.toString().padStart(64, '0')}`,
      createdAt: `2026-03-01T09:00:00.${counter.toString().padStart(3, '0')}Z`,
      providedInvariants: [],
    },
    ops: [],
  };
}

/** A space where every contract it names loads, so a test fails only when the derived argument is wrong. */
function space(packages: readonly OnDiskMigrationPackage[], refs: Refs = {}) {
  const created = createAggregateContractSpace({
    spaceId: 'app',
    packages,
    refs,
    headRef: null,
    refsDir: '/project/migrations/refs',
    migrationsDir: '/project/migrations',
    resolveContract: () => ({ storage: { storageHash: C } }) as Contract,
    deserializeContract: (json) => json as Contract,
  });
  vi.spyOn(created, 'contractAt').mockImplementation((async (
    hash: string,
    opts?: { readonly refName?: string },
  ) => ({
    hash,
    contract: { storage: { storageHash: hash } } as Contract,
    contractJson: {},
    contractDts: '',
    provenance: opts?.refName === undefined ? 'graph-node' : 'ref',
  })) as AggregateContractSpace['contractAt']);
  return created;
}

function planSpaceOf(aggregateSpace: AggregateContractSpace) {
  return { graph: aggregateSpace.graph(), refs: aggregateSpace.refs };
}

/** Where `migration plan --from <argument>` starts, as its resolver reads it. */
async function resolvedStart(
  aggregateSpace: AggregateContractSpace,
  argument: MigrationPlanArgument,
): Promise<string | null> {
  if (argument.kind !== 'reference') throw new Error(`not a reference: ${argument.kind}`);
  const resolved = await resolveFromForPlan({
    migrationDirResolution: MIGRATION_DIR_RESOLUTION,
    optionsFrom: argument.reference,
    space: aggregateSpace,
  });
  if (!resolved.ok) throw resolved.failure;
  return resolved.value.fromHash;
}

const ref = (hash: string) => ({ hash, invariants: [] });

/** The `--from` derived for a database at `position`, for a plan to the emitted contract unless `end` says otherwise. */
function fromOf(
  aggregateSpace: AggregateContractSpace,
  position: DatabasePosition,
  end: PlanEnd = { kind: 'emitted' },
): MigrationPlanArgument {
  return migrationPlanArguments(planSpaceOf(aggregateSpace), position, end, '{bin} db sign').from;
}

describe('migrationPlanArguments names a --from migration plan resolves to the intended start', () => {
  it.each<{
    readonly name: string;
    readonly packages: () => readonly OnDiskMigrationPackage[];
    readonly refs?: Refs;
    readonly start: DatabasePosition;
    readonly end?: PlanEnd;
    readonly startsAt: string | null;
  }>([
    {
      name: 'a contract a migration records, for a plan to a recorded contract',
      packages: () => [pkg(E, A), pkg(A, B)],
      start: { kind: 'contract', hash: A },
      end: { kind: 'contract', hash: B },
      startsAt: A,
    },
    {
      name: 'a database behind its history, for a plan to the emitted contract: where the history continues to',
      packages: () => [pkg(E, A), pkg(A, B)],
      start: { kind: 'contract', hash: A },
      startsAt: B,
    },
    {
      name: 'a database a rollback brought back, for a plan to the emitted contract: where it is',
      packages: () => [pkg(E, A), pkg(A, B), pkg(B, A)],
      start: { kind: 'contract', hash: A },
      startsAt: A,
    },
    {
      name: 'a database before a rollback cycle a later migration leaves: past the cycle',
      packages: () => [pkg(E, A), pkg(A, B), pkg(B, A), pkg(A, C)],
      start: { kind: 'contract', hash: A },
      startsAt: C,
    },
    {
      name: 'an empty database, from where its history ends',
      packages: () => [pkg(E, A), pkg(A, B)],
      start: { kind: 'unmarked' },
      startsAt: B,
    },
    {
      name: 'an empty database whose history starts at a baseline',
      packages: () => [pkg(A, B)],
      start: { kind: 'unmarked' },
      startsAt: null,
    },
    {
      name: 'a contract only a ref records, while the space has no migrations',
      packages: () => [],
      refs: { staging: ref(OFF_GRAPH), db: ref(OFF_GRAPH) },
      start: { kind: 'contract', hash: OFF_GRAPH },
      startsAt: OFF_GRAPH,
    },
  ])('$name', async ({ packages, refs, start, end, startsAt }) => {
    const aggregateSpace = space(packages(), refs);
    expect(await resolvedStart(aggregateSpace, fromOf(aggregateSpace, start, end))).toBe(startsAt);
  });

  it('offers @empty only as a choice for a database with no signature and no migrations, which may need adopting', async () => {
    const aggregateSpace = space([]);
    const argument = fromOf(aggregateSpace, { kind: 'unmarked' });
    expect(argument).toMatchObject({
      kind: 'ambiguous',
      candidates: ['@empty'],
      reason: expect.stringContaining('`{bin} db sign`'),
    });
    expect(await resolvedStart(aggregateSpace, { kind: 'reference', reference: '@empty' })).toBe(
      null,
    );
  });

  it('names the db sign it is given in the choice for a database with no signature and no migrations', () => {
    const aggregateSpace = space([]);
    expect(
      migrationPlanArguments(
        planSpaceOf(aggregateSpace),
        { kind: 'unmarked' },
        { kind: 'emitted' },
        '{bin} db sign --db <url>',
      ).from,
    ).toMatchObject({
      kind: 'ambiguous',
      reason: expect.stringContaining(
        'record it with `{bin} db sign --db <url>`, then plan from there',
      ),
    });
  });

  it('gives a database behind a history with two ends the choice of both', () => {
    const aggregateSpace = space([pkg(E, A), pkg(A, B), pkg(A, C)]);
    expect(fromOf(aggregateSpace, { kind: 'contract', hash: A })).toEqual({
      kind: 'ambiguous',
      reason:
        'The migration history that continues from where the database is has more than one end',
      candidates: [B, C],
    });
  });

  it('names each end of a history that has several, each of which resolves', async () => {
    const aggregateSpace = space([pkg(E, A), pkg(A, B), pkg(A, C)]);
    const argument = fromOf(aggregateSpace, { kind: 'unmarked' });
    if (argument.kind !== 'ambiguous') throw new Error(`expected a choice, got ${argument.kind}`);
    expect(argument.candidates).toEqual([B, C]);
    for (const candidate of argument.candidates) {
      expect(await resolvedStart(aggregateSpace, { kind: 'reference', reference: candidate })).toBe(
        candidate,
      );
    }
  });

  it('names none for a contract nothing records, which migration plan refuses', async () => {
    const aggregateSpace = space([pkg(E, A)], { db: ref(OFF_GRAPH) });
    expect(fromOf(aggregateSpace, { kind: 'contract', hash: OFF_GRAPH })).toMatchObject({
      kind: 'none',
    });
    const resolved = await resolveFromForPlan({
      migrationDirResolution: MIGRATION_DIR_RESOLUTION,
      optionsFrom: OFF_GRAPH,
      space: aggregateSpace,
    });
    expect(resolved.ok).toBe(false);
  });
});

describe('the choice where the database is cannot be read names --from values migration plan resolves', () => {
  it.each<{
    readonly name: string;
    readonly packages: () => readonly OnDiskMigrationPackage[];
    readonly refs?: Refs;
    readonly candidates: readonly string[];
  }>([
    {
      name: 'with no migrations: the empty database and each ref',
      packages: () => [],
      refs: { staging: ref(OFF_GRAPH), db: ref(A) },
      candidates: ['@empty', 'db', 'staging'],
    },
    {
      name: 'with migrations: where the history ends',
      packages: () => [pkg(E, A), pkg(A, B), pkg(A, C)],
      candidates: [B, C],
    },
    {
      name: 'with a history that starts at a baseline: the empty database',
      packages: () => [pkg(A, B)],
      candidates: ['@empty'],
    },
  ])('$name', async ({ packages, refs, candidates }) => {
    const aggregateSpace = space(packages(), refs);
    const argument = fromOf(aggregateSpace, { kind: 'unknown', reason: 'Unread' });
    expect(argument).toEqual({ kind: 'ambiguous', reason: 'Unread', candidates });
    for (const candidate of candidates) {
      const resolved = await resolveFromForPlan({
        migrationDirResolution: MIGRATION_DIR_RESOLUTION,
        optionsFrom: candidate,
        space: aggregateSpace,
      });
      expect(resolved.ok, candidate).toBe(true);
    }
  });

  it('names no candidates when the space could not be read', () => {
    expect(migrationPlanChoice(undefined, 'Unread')).toEqual({
      kind: 'ambiguous',
      reason: 'Unread',
      candidates: [],
    });
  });

  it('names none for a contract no ref names while there are no migrations', () => {
    expect(fromOf(space([]), { kind: 'contract', hash: OFF_GRAPH })).toMatchObject({
      kind: 'none',
      reason: expect.stringContaining('`@empty` or a ref'),
    });
  });
});

describe('migrationPlanReplacing names the --from that plans a failed migration again', () => {
  it('names where it started, when another migration still records it', async () => {
    const failed = pkg(A, B);
    const packages = [pkg(E, A), failed];
    const aggregateSpace = space(packages);
    const argument = migrationPlanReplacing(
      { ...planSpaceOf(aggregateSpace), packages },
      { from: A, dirName: failed.dirName },
    );
    const remaining = space([packages[0]!]);
    expect(await resolvedStart(remaining, argument)).toBe(A);
  });

  it('names @empty for a first migration', async () => {
    const failed = pkg(E, A);
    expect(
      migrationPlanReplacing(
        { ...planSpaceOf(space([failed])), packages: [failed] },
        { from: E, dirName: failed.dirName },
      ),
    ).toEqual({ kind: 'reference', reference: '@empty' });
  });

  it('names none when deleting it leaves its start recorded by nothing', () => {
    const failed = pkg(A, B);
    const packages = [pkg(E, C), failed];
    expect(
      migrationPlanReplacing(
        { ...planSpaceOf(space(packages)), packages },
        { from: A, dirName: failed.dirName },
      ),
    ).toMatchObject({ kind: 'none' });
  });
});

describe('migrationPlanTo names a --to migration plan resolves to the intended end', () => {
  it('leaves --to out for a contract hash that is the one the run was given', () => {
    expect(
      migrationPlanTo(
        { ...planSpaceOf(space([pkg(E, A)])), emittedHash: OFF_GRAPH },
        { kind: 'contract', hash: OFF_GRAPH },
      ),
    ).toEqual({ kind: 'default' });
  });

  it('names none for a contract no migration records, which migration plan refuses', async () => {
    const aggregateSpace = space([pkg(E, A)]);
    expect(
      migrationPlanTo(planSpaceOf(aggregateSpace), { kind: 'contract', hash: OFF_GRAPH }),
    ).toMatchObject({ kind: 'none' });
    expect(
      (
        await resolveToForPlan(OFF_GRAPH, {
          space: aggregateSpace,
          migrationDirResolution: MIGRATION_DIR_RESOLUTION,
        })
      ).ok,
    ).toBe(false);
  });

  it.each<{ readonly name: string; readonly end: PlanEnd; readonly endsAt: string }>([
    { name: 'a ref', end: { kind: 'ref', name: 'production' }, endsAt: B },
    { name: 'a contract a migration records', end: { kind: 'contract', hash: A }, endsAt: A },
  ])('$name', async ({ end, endsAt }) => {
    const aggregateSpace = space([pkg(E, A)], { production: ref(B) });
    const argument = migrationPlanTo(planSpaceOf(aggregateSpace), end);
    if (argument.kind !== 'reference') throw new Error(`not a reference: ${argument.kind}`);
    const resolved = await resolveToForPlan(argument.reference, {
      space: aggregateSpace,
      migrationDirResolution: MIGRATION_DIR_RESOLUTION,
    });
    expect(resolved.ok && resolved.value.hash).toBe(endsAt);
  });

  it('leaves --to out for the emitted contract', () => {
    expect(migrationPlanTo(planSpaceOf(space([pkg(E, A)])), { kind: 'emitted' })).toEqual({
      kind: 'default',
    });
  });

  it('names none for a ref that names the empty contract, which migration plan refuses', async () => {
    const aggregateSpace = space([pkg(E, A)], { blank: ref(E) });
    expect(
      migrationPlanTo(planSpaceOf(aggregateSpace), { kind: 'ref', name: 'blank' }),
    ).toMatchObject({ kind: 'none' });
    expect(
      (
        await resolveToForPlan('blank', {
          space: aggregateSpace,
          migrationDirResolution: MIGRATION_DIR_RESOLUTION,
        })
      ).ok,
    ).toBe(false);
  });

  it('names none for the empty contract, which migration plan refuses', async () => {
    const aggregateSpace = space([pkg(E, A)]);
    expect(
      migrationPlanTo(planSpaceOf(aggregateSpace), { kind: 'contract', hash: E }),
    ).toMatchObject({ kind: 'none' });
    expect(
      (
        await resolveToForPlan('@empty', {
          space: aggregateSpace,
          migrationDirResolution: MIGRATION_DIR_RESOLUTION,
        })
      ).ok,
    ).toBe(false);
  });
});

describe('migrationPlansFromHistoryEnds names plans migration plan resolves, from each end of the history to the emitted contract', () => {
  it('starts each plan at an end of a forked history, by its directory, and leaves --to out', async () => {
    const first = pkg(E, A);
    const left = pkg(A, B);
    const right = pkg(A, C);
    const aggregateSpace = space([first, left, right], { db: ref(OFF_GRAPH) });
    const plans = migrationPlansFromHistoryEnds(planSpaceOf(aggregateSpace));

    expect(plans.map(({ end, plan }) => [end, plan.to])).toEqual([
      [left.dirName, { kind: 'default' }],
      [right.dirName, { kind: 'default' }],
    ]);
    expect(
      await Promise.all(plans.map(({ plan }) => resolvedStart(aggregateSpace, plan.from))),
    ).toEqual([B, C]);
  });
});

describe('migrationPlanFromRun names the start a run of migration plan resolved', () => {
  it.each<{
    readonly name: string;
    readonly packages: () => readonly OnDiskMigrationPackage[];
    readonly refs?: Refs;
  }>([
    { name: 'from the db ref it baselines', packages: () => [], refs: { db: ref(OFF_GRAPH) } },
    { name: 'from the empty database', packages: () => [] },
    { name: 'from the db ref on the graph', packages: () => [pkg(E, A)], refs: { db: ref(A) } },
  ])('$name', async ({ packages, refs }) => {
    const aggregateSpace = space(packages(), refs);
    const run = await resolveFromForPlan({
      migrationDirResolution: MIGRATION_DIR_RESOLUTION,
      optionsFrom: undefined,
      space: aggregateSpace,
    });
    if (!run.ok) throw run.failure;
    const resolution: FromResolution = run.value;
    const argument = migrationPlanFromRun(undefined, resolution);
    expect(await resolvedStart(aggregateSpace, argument)).toBe(resolution.fromHash);
  });
});

describe('a plan that carries a statement never starts at @empty', () => {
  it('drops @empty from the choice, and each candidate left resolves', async () => {
    const aggregateSpace = space([], { db: ref(OFF_GRAPH) });
    const argument = migrationPlanFromForStatements(
      fromOf(aggregateSpace, { kind: 'unknown', reason: 'The CLI could not read the database' }),
    );
    if (argument.kind !== 'ambiguous') throw new Error(`expected a choice, got ${argument.kind}`);
    expect(argument.candidates).toEqual(['db']);
    for (const candidate of argument.candidates) {
      expect(await resolvedStart(aggregateSpace, { kind: 'reference', reference: candidate })).toBe(
        OFF_GRAPH,
      );
    }
  });

  it('names no start, and says why, when @empty was the only one', () => {
    const aggregateSpace = space([]);
    expect(migrationPlanFromForStatements(fromOf(aggregateSpace, { kind: 'unmarked' }))).toEqual({
      kind: 'none',
      reason: expect.stringContaining(
        'A plan from `@empty` creates every model, so its statements name nothing it can resolve',
      ),
    });
  });

  it('names no start for an empty database whose plan would start at @empty', () => {
    expect(
      migrationPlanFromForStatements({ kind: 'reference', reference: '@empty' }),
    ).toMatchObject({ kind: 'none' });
  });
});

describe('unappliedMigrationNamesOnTheWay', () => {
  const BRANCH = 'f'.repeat(64);
  const graph = buildGraph([
    entry(E, A, 'm1'),
    entry(A, B, 'creates'),
    entry(B, C, 'drops'),
    entry(A, BRANCH, 'branch'),
  ]);
  const refs: Refs = { production: { hash: C, invariants: [] } };
  const namesFor = (storageHash: string, emittedHash: string, end: PlanEnd) => {
    const space = { graph, refs, emittedHash };
    const signature = { storageHash, invariants: [] };
    return unappliedMigrationNamesOnTheWay(
      space,
      signature,
      end,
      migrationPlanForDatabase(space, signature, end, '{bin} db sign'),
    );
  };

  it('names the migrations that lead to the end of the run, in the order they run', () => {
    expect(namesFor(A, C, { kind: 'emitted' })).toEqual(['creates', 'drops']);
    expect(namesFor(A, UNPLANNED, { kind: 'ref', name: 'production' })).toEqual([
      'creates',
      'drops',
    ]);
  });

  it('names those that run before the migration to plan, to each start the user can choose', () => {
    expect(namesFor(B, UNPLANNED, { kind: 'emitted' })).toEqual(['drops']);
    expect(namesFor(A, UNPLANNED, { kind: 'emitted' })).toEqual(['creates', 'drops', 'branch']);
  });

  it('names none when the database has applied all of them', () => {
    expect(namesFor(C, UNPLANNED, { kind: 'emitted' })).toEqual([]);
    expect(namesFor(C, C, { kind: 'emitted' })).toEqual([]);
  });
});

describe('migrationPlanForDatabase', () => {
  const graph = buildGraph([entry(E, A, 'm1'), entry(A, B, 'm2')]);
  const refs: Refs = {
    production: { hash: B, invariants: [] },
    seeded: { hash: B, invariants: ['seeded'] },
  };
  const planSpace = { graph, refs, emittedHash: B };
  const at = (storageHash: string) => ({ storageHash, invariants: [] });

  it('says migrations on disk lead from the database to the ref', () => {
    expect(
      migrationPlanForDatabase(
        planSpace,
        at(A),
        { kind: 'ref', name: 'production' },
        '{bin} db sign',
      ),
    ).toEqual({
      from: { kind: 'reference', reference: A },
      to: { kind: 'reference', reference: 'production' },
      position: { kind: 'contract', hash: A },
      migrationsToTarget: { kind: 'on-disk' },
    });
  });

  it('says migrations on disk lead to the emitted contract', () => {
    expect(
      migrationPlanForDatabase(planSpace, at(A), { kind: 'emitted' }, '{bin} db sign')
        .migrationsToTarget,
    ).toEqual({ kind: 'on-disk' });
  });

  it('names the invariants the ref requires that no migration on disk provides', () => {
    expect(
      [
        migrationPlanForDatabase(
          planSpace,
          at(C),
          { kind: 'ref', name: 'production' },
          '{bin} db sign',
        ),
        migrationPlanForDatabase(
          planSpace,
          at(A),
          { kind: 'ref', name: 'seeded' },
          '{bin} db sign',
        ),
        migrationPlanForDatabase(
          planSpace,
          at(B),
          { kind: 'ref', name: 'seeded' },
          '{bin} db sign',
        ),
        migrationPlanForDatabase(
          planSpace,
          at(B),
          { kind: 'ref', name: 'production' },
          '{bin} db sign',
        ),
      ].map(({ migrationsToTarget }) => migrationsToTarget),
    ).toEqual([
      { kind: 'plan-needed', missingInvariants: [] },
      { kind: 'plan-needed', missingInvariants: ['seeded'] },
      {
        kind: 'at-target-missing-invariants',
        missingInvariants: ['seeded'],
        newMigration: { from: B, emitFirst: false },
      },
      { kind: 'none-needed' },
    ]);
  });

  it('says nothing of migrations when the contract the end names is not known', () => {
    expect(
      migrationPlanForDatabase(planSpace, at(A), { kind: 'ref', name: 'unknown' }, '{bin} db sign'),
    ).not.toHaveProperty('migrationsToTarget');
  });

  it('reads only refs the ref map defines, not a name Object.prototype holds', () => {
    const constructorRef = { hash: B, invariants: [] };
    expect([
      migrationPlanForDatabase(
        { graph, refs: {}, emittedHash: B },
        at(A),
        {
          kind: 'ref',
          name: 'constructor',
        },
        '{bin} db sign',
      ),
      migrationPlanForDatabase(
        { graph, refs: { constructor: constructorRef }, emittedHash: B },
        at(A),
        { kind: 'ref', name: 'constructor' },
        '{bin} db sign',
      ).migrationsToTarget,
    ]).toEqual([
      {
        from: { kind: 'reference', reference: A },
        to: { kind: 'reference', reference: 'constructor' },
        position: { kind: 'contract', hash: A },
      },
      { kind: 'on-disk' },
    ]);
  });

  it('says when the plan starts past migrations the database has not applied', () => {
    expect(
      [at(A), at(B), null, at(E)].map(
        (signature) =>
          migrationPlanForDatabase(
            { graph, refs, emittedHash: C },
            signature,
            { kind: 'emitted' },
            '{bin} db sign',
          ).startsAfterUnapplied,
      ),
    ).toEqual([true, undefined, true, true]);
    expect(
      migrationPlanForDatabase(
        { graph, refs, emittedHash: C },
        at(A),
        {
          kind: 'ref',
          name: 'production',
        },
        '{bin} db sign',
      ),
    ).not.toHaveProperty('startsAfterUnapplied');
    expect(
      migrationPlanForDatabase(
        { graph: buildGraph([]), refs: { production: ref(A) }, emittedHash: C },
        at(A),
        { kind: 'emitted' },
        '{bin} db sign',
      ),
    ).toEqual({
      from: { kind: 'reference', reference: 'production' },
      to: { kind: 'default' },
      position: { kind: 'contract', hash: A },
      migrationsToTarget: { kind: 'plan-needed', missingInvariants: [] },
    });
  });
});
