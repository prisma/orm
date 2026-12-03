import { computeExecutionHash } from '@internal/contract/execution-hash';
import { describe, expect, it } from 'vitest';

const timestampNow = { kind: 'generator', id: 'timestampNow' } as const;

function mongoExecution(overrides?: { readonly field?: string; readonly onUpdate?: boolean }) {
  return {
    mutations: {
      defaults: [
        {
          ref: { namespace: '__unbound__', entry: 'posts', field: overrides?.field ?? 'updatedAt' },
          onCreate: timestampNow,
          ...(overrides?.onUpdate === false ? {} : { onUpdate: timestampNow }),
        },
      ],
    },
  };
}

function hashOf(execution: Record<string, unknown>): string {
  return computeExecutionHash({ execution });
}

describe('computeExecutionHash over a Mongo execution section', () => {
  it('hashes a fixed section to a fixed value', () => {
    expect(hashOf(mongoExecution())).toBe(
      '695761ab9ffedf9c659c8839c5e2cb8ef9ceedc46a8ec8970d3bc49f82b4e462',
    );
  });

  it('changes when a ref changes', () => {
    expect(hashOf(mongoExecution({ field: 'createdAt' }))).not.toBe(hashOf(mongoExecution()));
  });

  it('changes when a phase changes', () => {
    expect(hashOf(mongoExecution({ onUpdate: false }))).not.toBe(hashOf(mongoExecution()));
  });
});
