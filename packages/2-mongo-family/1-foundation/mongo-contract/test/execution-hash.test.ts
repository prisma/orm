import { computeExecutionHash } from '@internal/contract/test';
import { describe, expect, it } from 'vitest';

const timestampNow = { kind: 'generator', id: 'timestampNow' } as const;

function mongoExecution(overrides?: { readonly field?: string; readonly onUpdate?: boolean }) {
  return {
    mutations: {
      defaults: [
        {
          ref: { namespace: 'unbound', entry: 'posts', field: overrides?.field ?? 'updatedAt' },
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
      '8ba31ad96a871382f9377282bfd4115165a80078553463c37c26b377ce95bea3',
    );
  });

  it('changes when a ref changes', () => {
    expect(hashOf(mongoExecution({ field: 'createdAt' }))).not.toBe(hashOf(mongoExecution()));
  });

  it('changes when a phase changes', () => {
    expect(hashOf(mongoExecution({ onUpdate: false }))).not.toBe(hashOf(mongoExecution()));
  });
});
