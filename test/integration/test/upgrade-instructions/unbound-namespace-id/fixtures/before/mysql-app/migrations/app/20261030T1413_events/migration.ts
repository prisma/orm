#!/usr/bin/env -S node
import { col, fn, Migration, MigrationCLI, primaryKey, sql } from '@prisma/orm-mysql/migration';
import type { Contract as End } from '../../snapshots/747829400a56bd19d6adad66b1c6fef0593f650b96a9198e024ae8e97416092b/contract';
import endContract from '../../snapshots/747829400a56bd19d6adad66b1c6fef0593f650b96a9198e024ae8e97416092b/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/ea6044a890bc269bc48128d193095a1e52303c067584cf75752c12aeacf07415/contract';
import startContract from '../../snapshots/ea6044a890bc269bc48128d193095a1e52303c067584cf75752c12aeacf07415/contract.json' with {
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
