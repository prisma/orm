import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { errorUnknownInvariant } from '@internal/migration-tools/errors';
import { unsatisfiedInvariants } from '@internal/migration-tools/migration-graph';
import { describe, expect, it } from 'vitest';
import {
  refuseMissingInvariantPath,
  refuseUnknownInvariants,
} from '../../src/control-api/operations/invariants';
import { errorAppSpaceNoInvariantPath } from '../../src/control-api/operations/no-invariant-path';
import { collectDeclaredInvariants } from '../../src/utils/command-helpers';
import { buildGraph, entry } from '../utils/graph-helpers';

const HASH_A = `${'a'.repeat(64)}`;
const HASH_B = `${'b'.repeat(64)}`;

const graph = buildGraph([
  entry(EMPTY_CONTRACT_HASH, HASH_A, 'm1'),
  { ...entry(HASH_A, HASH_B, 'm2'), invariants: ['inv-a'] },
]);

describe('refuseUnknownInvariants', () => {
  it('returns null when every ref invariant is declared on a graph edge', () => {
    expect(
      refuseUnknownInvariants({
        graph,
        signatureInvariants: [],
        refInvariants: ['inv-a'],
        refName: 'production',
      }),
    ).toBeNull();
  });

  it('returns null when the invariant is only present on the live signature', () => {
    expect(
      refuseUnknownInvariants({
        graph,
        signatureInvariants: ['inv-live'],
        refInvariants: ['inv-live'],
        refName: 'production',
      }),
    ).toBeNull();
  });

  it('refuses an invariant neither declared nor on the signature with the UNKNOWN_INVARIANT envelope', () => {
    const refusal = refuseUnknownInvariants({
      graph,
      signatureInvariants: [],
      refInvariants: ['inv-a', 'inv-x'],
      refName: 'production',
    });
    const declared = collectDeclaredInvariants(graph);
    expect(refusal?.toEnvelope()).toEqual(
      errorUnknownInvariant({
        refName: 'production',
        unknown: ['inv-x'],
        declared: [...declared].sort(),
      }).toEnvelope(),
    );
  });
});

describe('refuseMissingInvariantPath', () => {
  const advice = {
    spaceId: 'app',
    emittedHash: HASH_B,
    apply: '{bin} db migrate --to production',
    invocation: undefined,
  };

  it('returns null when a path satisfies the missing invariants', () => {
    expect(
      refuseMissingInvariantPath({
        ...advice,
        graph,
        originHash: HASH_A,
        targetHash: HASH_B,
        required: ['inv-a'],
        refName: 'production',
      }),
    ).toBeNull();
  });

  it('refuses with errorAppSpaceNoInvariantPath built from the same inputs when no route provides them', () => {
    const refusal = refuseMissingInvariantPath({
      ...advice,
      graph,
      originHash: HASH_A,
      targetHash: HASH_B,
      required: ['inv-x'],
      refName: 'production',
    });

    expect({ required: refusal?.meta?.['required'], missing: refusal?.meta?.['missing'] }).toEqual({
      required: ['inv-x'],
      missing: ['inv-x'],
    });
    expect(refusal?.toEnvelope()).toEqual(
      errorAppSpaceNoInvariantPath({
        ...advice,
        graph,
        fromHash: HASH_A,
        targetHash: HASH_B,
        required: ['inv-x'],
        refName: 'production',
        unsatisfied: unsatisfiedInvariants(graph, HASH_A, HASH_B, new Set(['inv-x'])),
      }).toEnvelope(),
    );
  });
});
