import type { AggregateDescriptor } from '@internal/framework-components/components';
import { blindCast } from '@internal/utils/casts';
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
    | { readonly kind: 'trait'; readonly trait: 'equality' }
    | { readonly kind: 'codec'; readonly codecId: string },
): AggregateDescriptor => ({
  operation: 'sum',
  input,
  output: { kind: 'codec', codecId: 'pg/int4@1' },
  nullable: true,
});

const sumOfAnything: AggregateDescriptor = {
  operation: 'sum',
  input: { kind: 'any' },
  output: { kind: 'codec', codecId: 'pg/int4@1' },
  nullable: true,
};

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

  it('keeps a target and its adapter giving one name for different codecs, and refuses one codec', () => {
    const stack = (adapterCodecId: string) => ({
      target: component('postgres', {
        queryOperations: () => ({ size: { self: { codecId: 'pg/int4@1' }, impl } }),
      }),
      adapter: component('postgres-adapter', {
        queryOperations: () => ({ size: { self: { codecId: adapterCodecId }, impl } }),
      }),
      extensions: [],
    });

    const settled = settleSqlQueryOperations(stack('acme/vec@1'), codecs);
    expect({
      byName: settled.byName.get('size')?.length,
      fromExtensions: settled.fromExtensions.get('size'),
    }).toEqual({ byName: 2, fromExtensions: undefined });
    expect(() => settleSqlQueryOperations(stack('pg/int4@1'), codecs)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        meta: { operation: 'size', codecId: 'pg/int4@1', packIds: ['postgres'] },
      }),
    );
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

  it("refuses an extension's aggregate beside the target's query operation of its name", () => {
    expect(() =>
      settleSqlQueryOperations(
        {
          target: component('postgres', {
            queryOperations: () => ({ median: { self: { codecId: 'pg/int4@1' }, impl } }),
          }),
          adapter: component('postgres'),
          extensions: [
            component('acme', {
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
        message:
          'Package "acme" provides the aggregate operation "median" and package "postgres" the query operation "median", which share fns.median where a query aggregates. Compose only one of these packages, or rename the operation in one of them; an extension avoids this by giving its operations a prefix of its own.',
        meta: { operation: 'median', packIds: ['acme', 'postgres'] },
      }),
    );
  });

  it('leaves a malformed aggregate descriptor to the aggregate registry', () => {
    const malformed = blindCast<AggregateDescriptor, 'a descriptor missing every field'>({});
    expect(() =>
      settleSqlQueryOperations(
        {
          target: component('postgres'),
          adapter: component('postgres'),
          extensions: [component('acme', { types: { aggregateDescriptors: [malformed] } })],
        },
        codecs,
      ),
    ).not.toThrow();
  });

  describe('aggregate overloads of one operation', () => {
    const stack = (
      targetAggregates: readonly AggregateDescriptor[],
      extensionAggregates: readonly AggregateDescriptor[],
    ) => ({
      target: component('postgres', { types: { aggregateDescriptors: targetAggregates } }),
      adapter: component('postgres'),
      extensions: [component('acme', { types: { aggregateDescriptors: extensionAggregates } })],
    });

    it("refuse an input-agnostic overload beside another package's exact overload", () => {
      expect(() =>
        settleSqlQueryOperations(
          stack([sumOfAnything], [sumOf({ kind: 'codec', codecId: 'acme/vec@1' })]),
          codecs,
        ),
      ).toThrow(
        expect.objectContaining({
          code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
          meta: { operation: 'sum', codecId: 'acme/vec@1', packIds: ['postgres', 'acme'] },
        }),
      );
    });

    it("refuse two trait overloads of one package on a codec another package's overload reaches", () => {
      expect(() =>
        settleSqlQueryOperations(
          stack(
            [
              sumOf({ kind: 'trait', trait: 'numeric' }),
              sumOf({ kind: 'trait', trait: 'equality' }),
            ],
            [sumOf({ kind: 'codec', codecId: 'pg/int4@1' })],
          ),
          codecs,
        ),
      ).toThrow(
        expect.objectContaining({
          meta: { operation: 'sum', codecId: 'pg/int4@1', packIds: ['postgres', 'acme'] },
        }),
      );
    });

    it('keep overloads from two packages on different codecs', () => {
      expect(() =>
        settleSqlQueryOperations(
          stack(
            [sumOf({ kind: 'codec', codecId: 'pg/int4@1' })],
            [sumOf({ kind: 'codec', codecId: 'acme/vec@1' })],
          ),
          codecs,
        ),
      ).not.toThrow();
    });
  });
});
