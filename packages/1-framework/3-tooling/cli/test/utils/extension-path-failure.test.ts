import { unsatisfiedInvariants } from '@internal/migration-tools/migration-graph';
import { describe, expect, it } from 'vitest';
import { errorExtensionNoInvariantPath } from '../../src/utils/extension-path-failure';
import { buildGraph, entry } from './graph-helpers';

const FROM = `sha256:${'1'.repeat(64)}`;
const HEAD = `sha256:${'2'.repeat(64)}`;

/** A space at FROM whose head requires `left-x` and `right-y`: `right-y` only off every route when `offRoute`, otherwise each on its own route. */
function failure(offRoute: boolean) {
  const LEFT = `sha256:${'3'.repeat(64)}`;
  const graph = buildGraph([
    { ...entry(FROM, LEFT, 'left'), invariants: ['left-x'] },
    entry(LEFT, HEAD, 'left_close'),
    {
      ...entry(FROM, offRoute ? `sha256:${'4'.repeat(64)}` : HEAD, 'right'),
      invariants: ['right-y'],
    },
    ...(offRoute ? [entry(FROM, HEAD, 'direct')] : []),
  ]);
  return errorExtensionNoInvariantPath({
    spaceId: 'audit',
    fromHash: FROM,
    targetHash: HEAD,
    command: 'db migrate',
    invocation: { cwd: '/project', configPath: undefined, dbGiven: false },
    required: ['left-x', 'right-y'],
    unsatisfied: unsatisfiedInvariants(graph, FROM, HEAD, new Set(['left-x', 'right-y'])),
  });
}

const RETARGETING = /retarget|ref set|move the ref|change the ref|another ref|point the ref/i;

describe('errorExtensionNoInvariantPath', () => {
  it('never suggests retargeting or changing a ref', () => {
    for (const offRoute of [true, false]) {
      expect(JSON.stringify(failure(offRoute).toEnvelope())).not.toMatch(RETARGETING);
    }
  });

  it('names the data changes no route of the extension migrations provides', () => {
    expect(failure(true).why).toBe(
      `Extension space "audit" requires data changes its contract signature does not record: "right-y". No path through its migrations from the contract its signature names ("${FROM}") provides them. The migrations of extension space "audit" come with the extension.`,
    );
  });

  it('says no one route provides them all when each is on some route', () => {
    expect(failure(false).why).toBe(
      `Extension space "audit" requires data changes its contract signature does not record: "left-x", "right-y". Each one is on some path through its migrations from the contract its signature names ("${FROM}"), but no single path has them all. The migrations of extension space "audit" come with the extension.`,
    );
  });
});
