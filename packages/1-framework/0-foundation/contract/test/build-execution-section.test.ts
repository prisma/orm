import { describe, expect, it } from 'vitest';
import { buildExecutionSection } from '../src/build-execution-section';
import { computeExecutionHash } from '../src/hashing';

const timestampNow = { kind: 'generator', id: 'timestampNow' } as const;

function defaultFor(namespace: string, entry: string, field: string) {
  return { ref: { namespace, entry, field }, onCreate: timestampNow };
}

describe('buildExecutionSection', () => {
  it('returns undefined when there are no defaults', () => {
    expect(buildExecutionSection({ defaults: [] })).toBe(undefined);
  });

  it('sorts defaults by namespace, entry, then field and hashes the sorted section', () => {
    const input = [
      defaultFor('b', 'Post', 'createdAt'),
      defaultFor('a', 'User', 'updatedAt'),
      defaultFor('a', 'User', 'createdAt'),
      defaultFor('a', 'Post', 'updatedAt'),
    ];
    const section = buildExecutionSection({
      defaults: input,
    });
    const mutations = {
      defaults: [
        defaultFor('a', 'Post', 'updatedAt'),
        defaultFor('a', 'User', 'createdAt'),
        defaultFor('a', 'User', 'updatedAt'),
        defaultFor('b', 'Post', 'createdAt'),
      ],
    };
    expect(section).toEqual({
      executionHash: computeExecutionHash({
        execution: { mutations },
      }),
      mutations,
    });
    expect(input[0]).toEqual(defaultFor('b', 'Post', 'createdAt'));
  });

  it('orders entries by UTF-16 code unit, independent of the host locale', () => {
    const section = buildExecutionSection({
      defaults: [
        defaultFor('public', 'Ürün', 'createdAt'),
        defaultFor('public', 'user_profile', 'createdAt'),
        defaultFor('public', 'post', 'createdAt'),
        defaultFor('public', 'User', 'createdAt'),
      ],
    });
    expect(section).toEqual({
      executionHash: '4902f9ca43907015d31b0a82c5aa85951adf2eec39c79f48fec898d8d108d959',
      mutations: {
        defaults: [
          defaultFor('public', 'User', 'createdAt'),
          defaultFor('public', 'post', 'createdAt'),
          defaultFor('public', 'user_profile', 'createdAt'),
          defaultFor('public', 'Ürün', 'createdAt'),
        ],
      },
    });
  });
});
