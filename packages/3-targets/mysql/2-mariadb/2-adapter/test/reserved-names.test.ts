import { readFileSync } from 'node:fs';
import { createSqlOperationRegistry } from '@internal/sql-operations/test';
import targetDescriptor from '@internal/target-mariadb/runtime';
import { describe, expect, it } from 'vitest';
import adapterDescriptor from '../src/exports/runtime';

const { version: rootVersion } = JSON.parse(
  readFileSync(new URL('../../../../../../package.json', import.meta.url), 'utf8'),
) as { version: string };

const descriptors = [targetDescriptor, adapterDescriptor];

const impl = () => ({ returnType: { codecId: 'pg/bool@1', nullable: false } });

/** Whether `register` refuses the name from the target itself: the names on `builtinNames`. */
function refusedFromEveryPackage(name: string): boolean {
  try {
    createSqlOperationRegistry().register(name, { impl }, 'target');
    return false;
  } catch {
    return true;
  }
}

/** Whether the name is kept for the target and refused from an extension: the names on `targetOperationNames`. */
function refusedFromExtensionsOnly(name: string): boolean {
  if (refusedFromEveryPackage(name)) return false;
  const registry = createSqlOperationRegistry();
  registry.register(name, { impl }, 'extension');
  try {
    registry.settle([], 'target');
    return false;
  } catch {
    return true;
  }
}

const advice = (kind: string, list: string) =>
  rootVersion.startsWith('8.0.0-')
    ? `Until 8.0.0 is released, add each new ${kind} of a target or adapter to ${list} in packages/2-sql-family/1-core/operations/src/index.ts.`
    : `A ${kind} added after 8.0.0 must not go on ${list} in packages/2-sql-family/1-core/operations/src/index.ts: that would refuse every extension that already has a query operation with its name, which then wins over ours (ADR 342). Leave it off and change this test so the new name is not required on it.`;

describe('the names the target and its adapter have in 8.0', () => {
  it("include every aggregate operation, which no package's query operation may take", () => {
    const operations = descriptors.flatMap((descriptor) =>
      (descriptor.types?.aggregateDescriptors ?? []).map(({ operation }) => operation),
    );
    expect(
      [...new Set(operations)].filter((name) => !refusedFromEveryPackage(name)),
      advice('aggregate operation', 'builtinNames'),
    ).toEqual([]);
  });

  it("include every query operation, which no extension's query operation may take", () => {
    const names = descriptors.flatMap((descriptor) =>
      Object.keys(
        ('queryOperations' in descriptor ? descriptor.queryOperations?.() : undefined) ?? {},
      ),
    );
    expect(
      [...new Set(names)].filter((name) => !refusedFromExtensionsOnly(name)),
      advice('query operation', 'targetOperationNames'),
    ).toEqual([]);
  });
});
