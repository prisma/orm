import { settleSqlQueryOperations } from '@internal/sql-relational-core/query-operation-settlement';
import { describe, expect, it } from 'vitest';
import postgresTargetDescriptor from '../src/exports/runtime';

describe('an extension composed beside an operation the target has in 8.0', () => {
  it('is refused at start-up, so fns.fullTextMatches with an index keeps calling the target', () => {
    expect(() =>
      settleSqlQueryOperations(
        {
          target: postgresTargetDescriptor,
          adapter: { id: postgresTargetDescriptor.id },
          extensions: [
            {
              id: 'acme-search',
              queryOperations: () => ({
                fullTextMatches: {
                  self: { codecId: 'acme/bm25@1' },
                  impl: () => ({ returnType: { codecId: 'pg/bool@1', nullable: false } }),
                },
              }),
            },
          ],
        },
        [{ codecId: 'pg/text@1', traits: ['equality', 'textual'] }],
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        meta: { operation: 'fullTextMatches', packIds: ['acme-search'] },
      }),
    );
  });
});
