import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { describe, expect, it } from 'vitest';
import {
  appliedHashesFromLedger,
  deriveStatusOverlay,
  statusForMigrationHash,
} from '../../src/control-api/operations/migration-status-overlay';
import { mergeMigrationEdgeAnnotations } from '../../src/utils/formatters/migration-graph-space-render';
import { buildGraph, entry } from '../utils/graph-helpers';

const ROOT = EMPTY_CONTRACT_HASH;

describe('deriveStatusOverlay', () => {
  it('marks ledger hashes as applied on the real DB origin', () => {
    const graph = buildGraph([entry(ROOT, 'A', 'm1'), entry('A', 'B', 'm2')]);
    const annotations = deriveStatusOverlay({
      graph,
      targetHash: 'B',
      originHash: 'A',
      appliedMigrationHashes: new Set([graph.migrationByHash.get('mid_m1')!.migrationHash]),
    }).annotations;
    expect(statusForMigrationHash('mid_m1', annotations)).toBe('applied');
    expect(statusForMigrationHash('mid_m2', annotations)).toBe('pending');
  });

  it('marks pending the route db migrate --to takes for missing data changes, data-only migrations included', () => {
    // The merge QA: the database is at main's contract; the branch's data change is off the route
    // and a data-only migration at the merged contract provides it.
    const graph = buildGraph([
      entry(ROOT, 'C6', 'init'),
      entry('C6', 'MAIN', 'add_tag_description'),
      { ...entry('C6', 'BRANCH', 'add_nickname'), invariants: ['branch-x'] },
      entry('MAIN', 'MERGED', 'merge_feature'),
      { ...entry('MERGED', 'MERGED', 'branch_x'), invariants: ['branch-x'] },
    ]);
    const annotations = deriveStatusOverlay({
      graph,
      targetHash: 'MERGED',
      originHash: 'MAIN',
      appliedMigrationHashes: new Set(['mid_init', 'mid_add_tag_description']),
      requiredInvariants: new Set(['branch-x']),
    }).annotations;

    expect(
      ['merge_feature', 'branch_x', 'add_nickname'].map((dir) =>
        statusForMigrationHash(`mid_${dir}`, annotations),
      ),
    ).toEqual(['pending', 'pending', null]);
  });

  it('marks pending a data-only migration on the route that the ledger records, since db migrate runs it again', () => {
    const graph = buildGraph([
      entry(ROOT, 'A', 'init'),
      { ...entry('A', 'A', 'backfill'), invariants: ['backfill'] },
    ]);
    const annotations = deriveStatusOverlay({
      graph,
      targetHash: 'A',
      originHash: 'A',
      appliedMigrationHashes: new Set(['mid_init', 'mid_backfill']),
      requiredInvariants: new Set(['backfill']),
    }).annotations;

    expect(
      ['init', 'backfill'].map((dir) => statusForMigrationHash(`mid_${dir}`, annotations)),
    ).toEqual(['applied', 'pending']);
    expect(annotations.get('mid_backfill')).toEqual({ status: 'pending', runsAgain: true });
  });

  it('skips pending when the origin is not in the graph', () => {
    const graph = buildGraph([entry(ROOT, 'A', 'm1')]);
    const annotations = deriveStatusOverlay({
      graph,
      targetHash: 'A',
      originHash: 'off-graph-signature',
      appliedMigrationHashes: new Set(),
    }).annotations;
    expect([...annotations.values()].some((a) => a.status === 'pending')).toBe(false);
  });

  it('marks pending, running again, a migration on the route the ledger records, as after a rollback', () => {
    const graph = buildGraph([
      entry(ROOT, 'A', 'm1'),
      entry('A', 'B', 'm2'),
      entry('B', 'A', 'rollback'),
    ]);
    const annotations = deriveStatusOverlay({
      graph,
      targetHash: 'B',
      originHash: 'A',
      appliedMigrationHashes: new Set(['mid_m1', 'mid_m2', 'mid_rollback']),
    }).annotations;
    expect(Object.fromEntries(annotations)).toEqual({
      mid_m1: { status: 'applied' },
      mid_m2: { status: 'pending', runsAgain: true },
      mid_rollback: { status: 'applied' },
    });
  });

  it('takes the route the deploy takes through a data-only migration at the target that provides a required invariant', () => {
    // An extension at its head whose signature lacks an invariant its head ref requires.
    const graph = buildGraph([
      entry(ROOT, 'H', 'init'),
      { ...entry('H', 'H', 'backfill'), invariants: ['ext-backfill'] },
    ]);
    const annotations = deriveStatusOverlay({
      graph,
      targetHash: 'H',
      originHash: 'H',
      appliedMigrationHashes: new Set(['mid_init']),
      requiredInvariants: new Set(['ext-backfill']),
    }).annotations;
    expect(Object.fromEntries(annotations)).toEqual({
      mid_init: { status: 'applied' },
      mid_backfill: { status: 'pending' },
    });
  });

  it('marks every edge on the path when the signature is undefined', () => {
    const graph = buildGraph([entry(ROOT, 'A', 'm1'), entry('A', 'B', 'm2')]);
    const annotations = deriveStatusOverlay({
      graph,
      targetHash: 'B',
      originHash: ROOT,
      appliedMigrationHashes: new Set(),
    }).annotations;
    expect(statusForMigrationHash('mid_m1', annotations)).toBe('pending');
    expect(statusForMigrationHash('mid_m2', annotations)).toBe('pending');
  });

  it('marks all edges applied when the signature is at the target', () => {
    const graph = buildGraph([entry(ROOT, 'A', 'm1'), entry('A', 'B', 'm2')]);
    const annotations = deriveStatusOverlay({
      graph,
      targetHash: 'B',
      originHash: 'B',
      appliedMigrationHashes: new Set([
        graph.migrationByHash.get('mid_m1')!.migrationHash,
        graph.migrationByHash.get('mid_m2')!.migrationHash,
      ]),
    }).annotations;
    expect(statusForMigrationHash('mid_m1', annotations)).toBe('applied');
    expect(statusForMigrationHash('mid_m2', annotations)).toBe('applied');
    expect([...annotations.values()].some((a) => a.status === 'pending')).toBe(false);
  });
});

describe('mergeMigrationEdgeAnnotations', () => {
  it('composes list package facts with status overlay', () => {
    const list = new Map([['mid_m1', { operationCount: 2, invariants: ['inv_a'] as const }]]);
    const status = new Map([['mid_m1', { status: 'pending' as const }]]);
    expect(mergeMigrationEdgeAnnotations(list, status).get('mid_m1')).toEqual({
      operationCount: 2,
      invariants: ['inv_a'],
      status: 'pending',
    });
  });
});

describe('appliedHashesFromLedger', () => {
  it('collects exact migration hashes from ledger rows', () => {
    expect(
      appliedHashesFromLedger([
        { migrationHash: 'a' },
        { migrationHash: 'b' },
        { migrationHash: 'a' },
      ]),
    ).toEqual(new Set(['a', 'b']));
  });
});
