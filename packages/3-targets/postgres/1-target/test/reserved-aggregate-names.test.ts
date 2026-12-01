import { readFileSync } from 'node:fs';
import { reservedQueryOperationNames } from '@internal/sql-operations';
import { describe, expect, it } from 'vitest';
import { postgresAggregateDescriptors } from '../src/core/aggregates';

const { version: rootVersion } = JSON.parse(
  readFileSync(new URL('../../../../../package.json', import.meta.url), 'utf8'),
) as { version: string };

describe('the aggregate operations of the target', () => {
  it('are names no query operation may take', () => {
    expect(
      [...new Set(postgresAggregateDescriptors.map(({ operation }) => operation))].filter(
        (operation) => !reservedQueryOperationNames.has(operation),
      ),
      rootVersion.startsWith('8.0.0-')
        ? 'Until 8.0.0 is released, add each new aggregate operation of a target to reservedQueryOperationNames.'
        : 'An aggregate operation added after 8.0.0 must not go on reservedQueryOperationNames: that would refuse every extension that already has a query operation with its name, which then wins over the aggregate in fns (ADR 342). Leave it off the list and change this test so the new operation is not required on it.',
    ).toEqual([]);
  });
});
