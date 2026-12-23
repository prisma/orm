import { createSqlOperationRegistry } from '@internal/sql-operations/test';
import { describe, expect, it } from 'vitest';
import descriptor from '../src/exports/runtime';

const impl = () => ({ returnType: { codecId: 'pg/bool@1', nullable: false } });

const operations = Object.entries(descriptor.queryOperations!());

/** A registry with the pgcrypto operation and another package's operation of the same name on another codec. */
function besideAnother(name: string) {
  const registry = createSqlOperationRegistry();
  const ours = descriptor.queryOperations!()[name]!;
  const theirs = { self: { codecId: 'acme/shape@1' }, impl };
  registry.register(name, ours, descriptor.id);
  registry.register(name, theirs, 'acme');
  return registry.settle([], 'postgres');
}

// pgcrypto is first released after 8.0, so none of its names is on ourExtensionOperationNames: in `fns` each gives way to an extension that already had it (ADR 342).
describe('the query operations pgcrypto adds after release 8.0', () => {
  it.each(operations.filter(([, operation]) => operation.self !== undefined).map(([name]) => name))(
    '%s gives way in fns to another package providing it',
    (name) => {
      expect(
        besideAnother(name)
          .fnsFallback.get(name)
          ?.map((entry) => entry.self),
      ).toEqual([{ codecId: 'acme/shape@1' }]);
    },
  );

  // An operation that applies to no field has no codec for `fns` to choose by, so another of its name is refused.
  it.each(['pgcryptoGenSalt', 'pgcryptoGenRandomBytes'])(
    'refuses another package providing %s, which applies to no field',
    (name) => {
      expect(() => besideAnother(name)).toThrow(
        `Packages "pgcrypto" and "acme" both provide the query operation "${name}"`,
      );
    },
  );
});
