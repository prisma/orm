import { createSqlOperationRegistry } from '@internal/sql-operations/test';
import { describe, expect, it } from 'vitest';
import descriptor from '../src/exports/runtime';

const impl = () => ({ returnType: { codecId: 'pg/bool@1', nullable: false } });

/** Whether `fns` treats the operation as one hstore has in 8.0: it stays beside an extension's operation of its name, where one added later gives way. */
function onTheListFor8(name: string): boolean {
  const registry = createSqlOperationRegistry();
  const ours = descriptor.queryOperations!()[name]!;
  registry.register(name, ours, descriptor.id);
  registry.register(name, { self: { codecId: 'acme/shape@1' }, impl }, 'acme');
  return registry.settle([], 'postgres').fnsFallback.get(name)?.includes(ours) ?? false;
}

describe('the query operations of hstore', () => {
  it('are none of them on the list of names from 8.0, since hstore is released after it', () => {
    const names = Object.keys(descriptor.queryOperations!());
    expect(names.length).toBeGreaterThan(0);
    expect(
      names.filter(onTheListFor8),
      'ADR 342: a name added after release 8.0 gives way in `fns` to an extension that already has it, so it stays off ourExtensionOperationNames in packages/2-sql-family/1-core/operations/src/sql-operations.ts.',
    ).toEqual([]);
  });
});
