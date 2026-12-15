import type { ControlPolicy } from '@internal/contract/types';
import { createSqlContract } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { allStorageElementsExternal } from '../../src/aggregate/all-external';

function contractWith(tableControl: ControlPolicy | undefined) {
  return {
    ...createSqlContract({
      target: 'postgres',
      storage: {
        namespaces: {
          __unbound__: {
            id: '__unbound__',
            entries: {
              table: {
                platform_users: tableControl === undefined ? {} : { control: tableControl },
              },
            },
          },
        },
      },
    }),
    defaultControlPolicy: 'external' as const,
  };
}

describe('allStorageElementsExternal', () => {
  it('is true when every element falls back to an external default', () => {
    expect(allStorageElementsExternal(contractWith(undefined))).toBe(true);
  });

  it('is false when an element declares a policy this release does not know', () => {
    expect(allStorageElementsExternal(contractWith('archived'))).toBe(false);
  });
});
