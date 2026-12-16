#!/usr/bin/env -S node
import { col, fn, Migration, MigrationCLI, primaryKey, sql } from '@prisma/orm-mysql/migration';
import type { Contract as End } from '../../snapshots/f3608ae1687742154da18ed7dfea1358aae349fbe4a5cbe5acc8e254f039ccbd/contract';
import endContract from '../../snapshots/f3608ae1687742154da18ed7dfea1358aae349fbe4a5cbe5acc8e254f039ccbd/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/b934e681037260855f5095254766a06b068b5c5a608d68ba82393e5fc4143e08/contract';
import startContract from '../../snapshots/b934e681037260855f5095254766a06b068b5c5a608d68ba82393e5fc4143e08/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        table: 'Event',
        columns: [
          col('createdAt', 'datetime(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'mysql/datetime@1', typeParams: { precision: 3 } },
          }),
          col('day', 'date', { notNull: true, codecRef: { codecId: 'mysql/date-string@1' } }),
          col('id', 'int', {
            notNull: true,
            default: fn(sql`autoincrement()`),
            codecRef: { codecId: 'mysql/int@1' },
          }),
          col('opensAt', 'time(6)', {
            notNull: true,
            codecRef: { codecId: 'mysql/time-string@1', typeParams: { precision: 6 } },
          }),
          col('startsAt', 'datetime(3)', {
            notNull: true,
            codecRef: { codecId: 'mysql/datetime@1', typeParams: { precision: 3 } },
          }),
          col('title', 'varchar(191)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 191 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
