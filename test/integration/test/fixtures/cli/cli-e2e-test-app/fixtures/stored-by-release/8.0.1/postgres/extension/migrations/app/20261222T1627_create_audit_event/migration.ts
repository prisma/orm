#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/34af4bb17008d54bc83ea447802165a9bb3fd8a40bf55e9f9d8e3b6587bf128d/contract';
import endContract from '../../snapshots/34af4bb17008d54bc83ea447802165a9bb3fd8a40bf55e9f9d8e3b6587bf128d/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createSchema({ schema: 'audit' }),
      this.createSchema({ schema: 'public' }),
      this.createTable({
        schema: 'audit',
        table: 'audit_event',
        columns: [
          col('action', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('actor', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
