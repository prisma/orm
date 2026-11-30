import { describe, expect, it } from 'vitest';
import { perSpaceBlocks } from '../../src/orm/db/migration-blocks';

function rootLabels(kind: string, spaceId: string): unknown {
  const [tree] = perSpaceBlocks([{ spaceId, kind, operations: [] }], 'plan');
  return tree?.kind === 'tree' ? tree.roots.map((root) => root.label) : undefined;
}

describe('the label of each kind of contract space a run reports', () => {
  it('names the app space and an extension space', () => {
    expect([rootLabels('app', 'app'), rootLabels('extension', 'pgvector')]).toEqual([
      [[{ text: 'App space', tone: 'identifier' }]],
      [[{ text: 'Extension space: pgvector', tone: 'identifier' }]],
    ]);
  });

  it('treats a kind its own release cannot produce as a bug', () => {
    expect(() => rootLabels('shared', 'other')).toThrow(
      'A run reported a contract space of kind "shared".',
    );
  });
});
