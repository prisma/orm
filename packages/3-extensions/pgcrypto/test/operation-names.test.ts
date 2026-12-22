import { readFileSync } from 'node:fs';
import { createSqlOperationRegistry } from '@internal/sql-operations/test';
import { describe, expect, it } from 'vitest';
import descriptor from '../src/exports/runtime';

const { version: rootVersion } = JSON.parse(
  readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8'),
) as { version: string };

const impl = () => ({ returnType: { codecId: 'pg/bool@1', nullable: false } });

/** Whether `fns` treats the operation as one pgcrypto has in 8.0: it stays beside an extension's operation of its name, where one pgcrypto adds later gives way. */
function onTheListFor8(name: string): boolean {
  const registry = createSqlOperationRegistry();
  const ours = descriptor.queryOperations!()[name]!;
  registry.register(name, ours, descriptor.id);
  registry.register(name, { self: { codecId: 'acme/shape@1' }, impl }, 'acme');
  return registry.settle([], 'postgres').fnsFallback.get(name)?.includes(ours) ?? false;
}

const advice = rootVersion.startsWith('8.0.0-')
  ? 'Until release 8.0, add each new query operation of pgcrypto to ourExtensionOperationNames in packages/2-sql-family/1-core/operations/src/sql-operations.ts.'
  : 'A query operation added after release 8.0 must not go on ourExtensionOperationNames in packages/2-sql-family/1-core/operations/src/sql-operations.ts: it must give way to an extension that already has its name (ADR 342). Leave it off and change this test so the new name is not required on it.';

describe('the query operations pgcrypto has in 8.0', () => {
  it('are all on the list of its 8.0 names', () => {
    const names = Object.entries(descriptor.queryOperations!())
      .filter(([, operation]) => operation.self !== undefined)
      .map(([name]) => name);
    expect(names.length).toBeGreaterThan(0);
    expect(
      names.filter((name) => !onTheListFor8(name)),
      advice,
    ).toEqual([]);
  });

  // An operation that applies to no field has no codec for `fns` to choose by, so another of its name is refused whether the name is listed or not.
  it.each(['pgcryptoGenSalt', 'pgcryptoGenRandomBytes'])(
    'refuses another package providing %s, which applies to no field',
    (name) => {
      expect(() => onTheListFor8(name)).toThrow(
        `Packages "pgcrypto" and "acme" both provide the query operation "${name}"`,
      );
    },
  );
});
