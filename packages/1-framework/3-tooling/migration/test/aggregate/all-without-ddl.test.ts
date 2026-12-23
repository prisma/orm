import type { ControlPolicy } from '@internal/contract/types';
import { ifDefined } from '@internal/utils/defined';
import { createSqlContract } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { allStorageElementsWithoutDdl } from '../../src/aggregate/all-without-ddl';

function contractWith(
  defaultControlPolicy: ControlPolicy | undefined,
  ...tableControls: readonly (ControlPolicy | undefined)[]
) {
  return {
    ...createSqlContract({
      target: 'postgres',
      storage: {
        namespaces: {
          unbound: {
            id: 'unbound',
            entries: {
              table: Object.fromEntries(
                tableControls.map((control, index) => [
                  `platform_table_${index}`,
                  ifDefined('control', control),
                ]),
              ),
            },
          },
        },
      },
    }),
    ...ifDefined('defaultControlPolicy', defaultControlPolicy),
  };
}

describe('allStorageElementsWithoutDdl', () => {
  it.each<{
    name: string;
    defaultPolicy: ControlPolicy | undefined;
    tables: readonly (ControlPolicy | undefined)[];
    withoutDdl: boolean;
  }>([
    { name: 'external default', defaultPolicy: 'external', tables: [undefined], withoutDdl: true },
    { name: 'observed default', defaultPolicy: 'observed', tables: [undefined], withoutDdl: true },
    {
      name: 'external element under an observed default',
      defaultPolicy: 'observed',
      tables: [undefined, 'external'],
      withoutDdl: true,
    },
    {
      name: 'observed element under an external default',
      defaultPolicy: 'external',
      tables: [undefined, 'observed'],
      withoutDdl: true,
    },
    {
      name: 'external and observed elements with no default',
      defaultPolicy: undefined,
      tables: ['external', 'observed'],
      withoutDdl: true,
    },
    { name: 'no elements', defaultPolicy: undefined, tables: [], withoutDdl: true },
    { name: 'no policy', defaultPolicy: undefined, tables: [undefined], withoutDdl: false },
    {
      name: 'managed element among observed ones',
      defaultPolicy: 'observed',
      tables: [undefined, 'managed'],
      withoutDdl: false,
    },
    {
      name: 'tolerated element among observed ones',
      defaultPolicy: 'observed',
      tables: [undefined, 'tolerated'],
      withoutDdl: false,
    },
    {
      name: 'tolerated default',
      defaultPolicy: 'tolerated',
      tables: [undefined],
      withoutDdl: false,
    },
    {
      name: 'element policy this release does not know',
      defaultPolicy: 'observed',
      tables: ['archived'],
      withoutDdl: false,
    },
    {
      name: 'default this release does not know, even for observed and external elements',
      defaultPolicy: 'archived',
      tables: ['observed', 'external'],
      withoutDdl: false,
    },
  ])('$name: $withoutDdl', ({ defaultPolicy, tables, withoutDdl }) => {
    expect(allStorageElementsWithoutDdl(contractWith(defaultPolicy, ...tables))).toBe(withoutDdl);
  });
});
