import mariadbAdapter from '@internal/adapter-mariadb/runtime';
import type { Contract } from '@internal/contract/types';
import mariadbDriver from '@internal/driver-mariadb/runtime';
import {
  createMysqlClient,
  type MysqlClient,
  type MysqlClientFactory,
  type MysqlOptions,
  type MysqlOptionsBase,
  type MysqlOrm,
  type MysqlQueryMembers,
  type MysqlStaticMembers,
  type MysqlTransactionCallback,
  type MysqlTransactionContext,
  mysqlUrlSchemes,
} from '@internal/mysql/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { CollectionClasses, NoCollectionClasses } from '@internal/sql-orm-client';
import mariadbTarget from '@internal/target-mariadb/runtime';

export type MariadbTargetId = typeof mariadbTarget.targetId;

export type MariadbOptionsBase = MysqlOptionsBase<MariadbTargetId>;

export type MariadbOptions<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
> = MysqlOptions<TContract, TCollections, MariadbTargetId>;

export type MariadbClient<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
> = MysqlClient<TContract, TCollections, MariadbTargetId>;

export type MariadbOrm<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
> = MysqlOrm<TContract, TCollections>;

export type MariadbQueryMembers<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
> = MysqlQueryMembers<TContract, TCollections>;

export type MariadbStaticMembers<TContract extends Contract<SqlStorage>> = MysqlStaticMembers<
  TContract,
  MariadbTargetId
>;

export type MariadbTransactionContext<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
> = MysqlTransactionContext<TContract, TCollections>;

export type MariadbTransactionCallback<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract>,
  R,
> = MysqlTransactionCallback<TContract, TCollections, R>;

/**
 * Creates a lazy MariaDB client, as `mysql()` creates a MySQL one. It takes a `mariadb://` or `mysql://` URL. The database opens on the first query or `connect()`.
 *
 * @example
 * ```ts
 * import { contractFromJson } from '@prisma/orm-mariadb/static';
 * import mariadb from '@prisma/orm-mariadb/runtime';
 * import type { Contract } from './contract.d';
 * import contractJson from './contract.json' with { type: 'json' };
 *
 * export const contract = contractFromJson<Contract>(contractJson);
 * export const db = mariadb({ contract, url: process.env.DATABASE_URL });
 * ```
 */
const mariadb: MysqlClientFactory<MariadbTargetId, typeof mariadbAdapter, typeof mariadbDriver> =
  createMysqlClient({
    target: mariadbTarget,
    adapter: mariadbAdapter,
    driver: mariadbDriver,
    urlSchemes: ['mariadb', ...mysqlUrlSchemes],
  });

export default mariadb;
