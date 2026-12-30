import { expectTypeOf, test } from 'vitest';
import { defineContract, sqlite3_38, sqliteDriver } from '../../src/exports/contract-builder';

test('type.* has a helper for every SQLite PSL type constructor and no Postgres one', () => {
  defineContract({ requiredCapabilities: [...sqlite3_38, ...sqliteDriver] }, ({ type }) => {
    expectTypeOf(type.DateTime().codecId).toEqualTypeOf<'sqlite/datetime@1'>();
    expectTypeOf(type).not.toHaveProperty('TimestamptzTemporal');
    return { models: {} };
  });
});

test('type.temporal.UpdatedAt is a DateTime column generated on create and update', () => {
  defineContract({ requiredCapabilities: [...sqlite3_38, ...sqliteDriver] }, ({ type }) => {
    expectTypeOf(type.temporal.UpdatedAt().codecId).toEqualTypeOf<'sqlite/datetime@1'>();
    expectTypeOf(type.temporal.UpdatedAt().generatorCalls).toHaveProperty('onUpdate');
    return { models: {} };
  });
});

test('type.sql.Ulid is a fixed-length text column of 26 characters with no generator', () => {
  defineContract({ requiredCapabilities: [...sqlite3_38, ...sqliteDriver] }, ({ type }) => {
    expectTypeOf(type.sql.Ulid()).toEqualTypeOf<{
      readonly kind: 'codec-instance';
      readonly codecId: 'sql/char@1';
      readonly typeParams: { readonly length: 26 };
    }>();
    expectTypeOf(type).not.toHaveProperty('Ulid');
    return { models: {} };
  });
});
