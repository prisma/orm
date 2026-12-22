import { createSqlOperationRegistry } from '@internal/sql-operations/test';
import { describe, expect, it } from 'vitest';
import descriptor from '../src/exports/runtime';

const impl = () => ({ returnType: { codecId: 'pg/bool@1', nullable: false } });

/** Whether `fns` treats the operation as one cube has in 8.0: it stays beside an extension's operation of its name, where one cube adds later gives way. */
function onTheListFor8(name: string): boolean {
  const registry = createSqlOperationRegistry();
  const ours = descriptor.queryOperations!()[name]!;
  registry.register(name, ours, descriptor.id);
  registry.register(name, { self: { codecId: 'acme/shape@1' }, impl }, 'acme');
  return registry.settle([], 'postgres').fnsFallback.get(name)?.includes(ours) ?? false;
}

describe('the query operations of cube, first released after 8.0', () => {
  it('give way to an extension that already has their name (ADR 342)', () => {
    const names = Object.keys(descriptor.queryOperations!());
    expect(names.length).toBeGreaterThan(0);
    expect(
      names.filter(onTheListFor8),
      'cube ships after release 8.0, so its entry in ourExtensionOperationNames in packages/2-sql-family/1-core/operations/src/sql-operations.ts stays empty.',
    ).toEqual([]);
  });
});
