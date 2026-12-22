import type { ControlPolicy } from '@internal/contract/types';
import { ifDefined } from '@internal/utils/defined';
import { createSqlContract } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { allStorageElementsReadOnly } from '../../src/aggregate/all-read-only';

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

describe('allStorageElementsReadOnly', () => {
  it.each<{
    name: string;
    defaultPolicy: ControlPolicy | undefined;
    tables: readonly (ControlPolicy | undefined)[];
    readOnly: boolean;
  }>([
    { name: 'external default', defaultPolicy: 'external', tables: [undefined], readOnly: true },
    { name: 'observed default', defaultPolicy: 'observed', tables: [undefined], readOnly: true },
    {
      name: 'external element under an observed default',
      defaultPolicy: 'observed',
      tables: [undefined, 'external'],
      readOnly: true,
    },
    {
      name: 'observed element under an external default',
      defaultPolicy: 'external',
      tables: [undefined, 'observed'],
      readOnly: true,
    },
    {
      name: 'external and observed elements with no default',
      defaultPolicy: undefined,
      tables: ['external', 'observed'],
      readOnly: true,
    },
    { name: 'no elements', defaultPolicy: undefined, tables: [], readOnly: true },
    { name: 'no policy', defaultPolicy: undefined, tables: [undefined], readOnly: false },
    {
      name: 'managed element among observed ones',
      defaultPolicy: 'observed',
      tables: [undefined, 'managed'],
      readOnly: false,
    },
    {
      name: 'tolerated element among observed ones',
      defaultPolicy: 'observed',
      tables: [undefined, 'tolerated'],
      readOnly: false,
    },
    { name: 'tolerated default', defaultPolicy: 'tolerated', tables: [undefined], readOnly: false },
    {
      name: 'element policy this release does not know',
      defaultPolicy: 'observed',
      tables: ['archived'],
      readOnly: false,
    },
    {
      name: 'default this release does not know, even for observed and external elements',
      defaultPolicy: 'archived',
      tables: ['observed', 'external'],
      readOnly: false,
    },
  ])('$name: $readOnly', ({ defaultPolicy, tables, readOnly }) => {
    expect(allStorageElementsReadOnly(contractWith(defaultPolicy, ...tables))).toBe(readOnly);
  });
});
