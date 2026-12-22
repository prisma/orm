#!/usr/bin/env -S node
import {
  col,
  fn,
  lit,
  Migration,
  MigrationCLI,
  primaryKey,
  sql,
} from '@prisma/orm-mariadb/migration';
import type { Contract as End } from '../../snapshots/aa21846e7063147cbdb5093792711879458b25b2bf344019c5c529f3b50d58a8/contract';
import endContract from '../../snapshots/aa21846e7063147cbdb5093792711879458b25b2bf344019c5c529f3b50d58a8/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/f3608ae1687742154da18ed7dfea1358aae349fbe4a5cbe5acc8e254f039ccbd/contract';
import startContract from '../../snapshots/f3608ae1687742154da18ed7dfea1358aae349fbe4a5cbe5acc8e254f039ccbd/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        table: 'Product',
        columns: [
          col('details', 'json', { notNull: true, codecRef: { codecId: 'mysql/json@1' } }),
          col('id', 'int', {
            notNull: true,
            default: fn(sql`autoincrement()`),
            codecRef: { codecId: 'mysql/int@1' },
          }),
          col('inStock', 'tinyint(1)', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'mysql/boolean@1' },
          }),
          col('name', 'varchar(191)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 191 } },
          }),
          col('notes', 'text', { codecRef: { codecId: 'mysql/text@1' } }),
          col('price', 'decimal(10,2)', {
            notNull: true,
            codecRef: { codecId: 'mysql/decimal@1', typeParams: { precision: 10, scale: 2 } },
          }),
          col('rating', 'double', { notNull: true, codecRef: { codecId: 'mysql/double@1' } }),
          col('sold', 'bigint', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'mysql/bigintnumber@1' },
          }),
          col('thumbnail', 'longblob', {
            notNull: true,
            codecRef: { codecId: 'mysql/longblob@1' },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
