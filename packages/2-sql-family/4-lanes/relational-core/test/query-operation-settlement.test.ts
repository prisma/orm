import type { AggregateDescriptor } from '@internal/framework-components/components';
import { describe, expect, it } from 'vitest';
import {
  type SqlStackComponent,
  settleSqlQueryOperations,
} from '../src/query-operation-settlement';

const impl = () => ({ returnType: { codecId: 'pg/float8@1', nullable: false } });

const codecs = [
  { codecId: 'pg/int4@1', traits: ['equality', 'numeric'] as const },
  { codecId: 'acme/vec@1', traits: ['equality'] as const },
];

const sumOf = (
  input:
    | { readonly kind: 'trait'; readonly trait: 'numeric' }
    | { readonly kind: 'codec'; readonly codecId: string },
): AggregateDescriptor => ({
  operation: 'sum',
  input,
  output: { kind: 'codec', codecId: 'pg/int4@1' },
  nullable: true,
});

const component = (id: string, rest: Omit<SqlStackComponent, 'id'> = {}): SqlStackComponent => ({
  id,
  ...rest,
});

describe('settleSqlQueryOperations', () => {
  it('counts the target and its adapter as one package', () => {
    const settled = settleSqlQueryOperations(
      {
        target: component('postgres', {
          types: { aggregateDescriptors: [sumOf({ kind: 'trait', trait: 'numeric' })] },
        }),
        adapter: component('postgres-adapter', {
          queryOperations: () => ({ distance: { self: { codecId: 'pg/int4@1' }, impl } }),
          types: {
            aggregateDescriptors: [sumOf({ kind: 'codec', codecId: 'pg/int4@1' })],
          },
        }),
        extensions: [
          component('acme', {
            queryOperations: () => ({ distance: { self: { codecId: 'acme/vec@1' }, impl } }),
          }),
        ],
      },
      codecs,
    );

    expect([...settled.fromExtensions.keys()]).toEqual(['distance']);
    expect(settled.fromExtensions.get('distance')?.[0]?.self).toEqual({ codecId: 'acme/vec@1' });
  });

  it("refuses an extension's aggregate beside a query operation of its name from the same extension", () => {
    expect(() =>
      settleSqlQueryOperations(
        {
          target: component('postgres'),
          adapter: component('postgres'),
          extensions: [
            component('acme', {
              queryOperations: () => ({ median: { self: { codecId: 'acme/vec@1' }, impl } }),
              types: {
                aggregateDescriptors: [
                  { ...sumOf({ kind: 'codec', codecId: 'acme/vec@1' }), operation: 'median' },
                ],
              },
            }),
          ],
        },
        codecs,
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        message:
          'Package "acme" provides both an aggregate operation and a query operation named "median", which share fns.median where a query aggregates. Rename one of them; a prefix of the extension\'s own avoids clashes with other packages too.',
        meta: { operation: 'median', packIds: ['acme'] },
      }),
    );
  });

  it("refuses an extension's aggregate overload on a codec the target's overload reaches", () => {
    expect(() =>
      settleSqlQueryOperations(
        {
          target: component('postgres'),
          adapter: component('postgres', {
            types: { aggregateDescriptors: [sumOf({ kind: 'trait', trait: 'numeric' })] },
          }),
          extensions: [
            component('acme', {
              types: { aggregateDescriptors: [sumOf({ kind: 'codec', codecId: 'pg/int4@1' })] },
            }),
          ],
        },
        codecs,
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        meta: { operation: 'sum', codecId: 'pg/int4@1', packIds: ['postgres', 'acme'] },
      }),
    );
  });
});
