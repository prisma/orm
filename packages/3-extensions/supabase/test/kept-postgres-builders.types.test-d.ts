/**
 * The signatures of the PostgreSQL facade's `ea_buildPostgresQueryMembers` and `ea_buildPostgresStaticContext` as release 8.0 of this extension calls them. That release accepts every later 8.x facade, so a facade function that no longer fits one of these breaks it. The API compatibility job cannot compare these two. When this file stops compiling, change the facade, not the signature here ([ADR 330](../../../../docs/architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md)).
 */

import type { NamespacedEnums } from '@internal/contract/enum-accessor';
import type { Contract } from '@internal/contract/types';
import {
  ea_buildPostgresQueryMembers,
  type NamespacedNativeEnums,
} from '@internal/postgres/runtime';
import { ea_buildPostgresStaticContext } from '@internal/postgres/static';
import type { Db, RawLane } from '@internal/sql-builder/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type {
  CollectionClasses,
  FragmentMember,
  orm,
  PrepareMember,
} from '@internal/sql-orm-client';
import type {
  ExecutionContext,
  Runtime,
  SqlExecutionStack,
  ToSqlMember,
  TransactionContext,
} from '@internal/sql-runtime';
import { expectTypeOf, test } from 'vitest';

type QueryMembersBuilder = <
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract>,
>(
  options: {
    readonly context: ExecutionContext<TContract>;
    readonly collections: TCollections | undefined;
    readonly sql: Db<TContract>;
    readonly raw: RawLane<TContract>;
    readonly toSql: ToSqlMember['toSql'];
    readonly prepareRuntime: Pick<Runtime, 'prepare'>;
  },
  txCtx: TransactionContext,
) => {
  readonly sql: Db<TContract>;
  readonly orm: ReturnType<typeof orm<TContract, TCollections>>;
  readonly raw: RawLane<TContract>;
  readonly toSql: ToSqlMember['toSql'];
  readonly prepare: PrepareMember<TContract>['prepare'];
  readonly fragment: FragmentMember<TContract>['fragment'];
};

type StaticContextBuilder = <TContract extends Contract<SqlStorage>>(
  contract: TContract,
  context: ExecutionContext<TContract>,
  stack: SqlExecutionStack<'postgres'>,
) => {
  readonly sql: Db<TContract>;
  readonly raw: RawLane<TContract>;
  readonly toSql: ToSqlMember['toSql'];
  readonly enums: NamespacedEnums<TContract>;
  readonly nativeEnums: NamespacedNativeEnums<TContract>;
  readonly fragment: FragmentMember<TContract>['fragment'];
};

test('ea_buildPostgresQueryMembers takes and returns what release 8.0 of this extension relies on', () => {
  expectTypeOf(ea_buildPostgresQueryMembers).toExtend<QueryMembersBuilder>();
});

test('ea_buildPostgresStaticContext takes and returns what release 8.0 of this extension relies on', () => {
  expectTypeOf(ea_buildPostgresStaticContext).toExtend<StaticContextBuilder>();
});
