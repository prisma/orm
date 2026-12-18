import type { ContractWithTypeMaps, TypeMapsPhantomKey } from '@internal/sql-contract/types';
import type { RuntimeQueryable as OrmRuntimeQueryable } from '@internal/sql-orm-client';
import type {
  PreparedExecution,
  PreparedStatement,
  QueryableRuntime,
  startActivityOn,
  withTransaction,
} from '@internal/sql-runtime';
import type { CodecTypes } from '@internal/target-sqlite/codec-types';
import { describe, expectTypeOf, test } from 'vitest';
import type { SqliteClient } from '../src/runtime/sqlite';
import type { Contract as FixtureContract } from './fixtures/namespaced-contract';

type Contract = ContractWithTypeMaps<
  Omit<FixtureContract, TypeMapsPhantomKey>,
  { codecTypes: CodecTypes }
>;
declare const db: SqliteClient<Contract>;

declare const statement: PreparedStatement<Record<string, never>, { id: number }>;
declare const execution: PreparedExecution<Record<string, never>>;

describe('db.runtime() and db.connect() give the runtime of the client as a queryable', () => {
  test('without the lifecycle the client owns', () => {
    expectTypeOf(db.runtime()).toEqualTypeOf<QueryableRuntime>();
    expectTypeOf(db.connect()).toEqualTypeOf<Promise<QueryableRuntime>>();
    expectTypeOf(db.runtime()).not.toHaveProperty('close');
    expectTypeOf(db.runtime()).not.toHaveProperty('telemetry');
    expectTypeOf(db.runtime()).not.toHaveProperty('prepare');
    expectTypeOf(db.runtime().connection).toBeFunction();
  });

  test('that prepared statements, withTransaction, startActivityOn and orm() still accept', () => {
    expectTypeOf(db.runtime()).toExtend<Parameters<typeof statement.query>[0]>();
    expectTypeOf(db.runtime()).toExtend<Parameters<typeof execution.execute>[0]>();
    expectTypeOf(db.runtime()).toExtend<Parameters<typeof withTransaction>[0]>();
    expectTypeOf(db.runtime()).toExtend<Parameters<typeof startActivityOn>[0]>();
    expectTypeOf(db.runtime()).toExtend<OrmRuntimeQueryable>();
  });
});
