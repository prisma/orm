import { readFileSync } from 'node:fs';
import { reservedQueryOperationNames } from '@internal/sql-operations';
import targetDescriptor from '@internal/target-mariadb/runtime';
import { describe, expect, it } from 'vitest';
import adapterDescriptor from '../src/exports/runtime';

const { version: rootVersion } = JSON.parse(
  readFileSync(new URL('../../../../../../package.json', import.meta.url), 'utf8'),
) as { version: string };

const descriptors = [targetDescriptor, adapterDescriptor];

const notReserved = (names: readonly string[]) =>
  [...new Set(names)].filter((name) => !reservedQueryOperationNames.has(name));

const advice = (kind: string) =>
  rootVersion.startsWith('8.0.0-')
    ? `Until 8.0.0 is released, add each new ${kind} of a target or adapter to reservedQueryOperationNames.`
    : `A ${kind} added after 8.0.0 must not go on reservedQueryOperationNames: that would refuse every extension that already has a query operation with its name, which then wins over ours (ADR 342). Leave it off the list and change this test so the new name is not required on it.`;

describe('the names the target and its adapter have in 8.0', () => {
  it('include every aggregate operation, which no query operation may take', () => {
    const operations = descriptors.flatMap((descriptor) =>
      (descriptor.types?.aggregateDescriptors ?? []).map(({ operation }) => operation),
    );
    expect(notReserved(operations), advice('aggregate operation')).toEqual([]);
  });

  it("include every query operation, which no extension's query operation may take", () => {
    const names = descriptors.flatMap((descriptor) =>
      Object.keys(
        ('queryOperations' in descriptor ? descriptor.queryOperations?.() : undefined) ?? {},
      ),
    );
    expect(notReserved(names), advice('query operation')).toEqual([]);
  });
});
