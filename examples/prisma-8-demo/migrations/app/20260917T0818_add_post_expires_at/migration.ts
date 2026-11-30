#!/usr/bin/env -S node
import { col, fn, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/5dfde742c77bdb0d526395291f6188fe22b47d4b7104bcd31828947e25551691/contract';
import startContract from '../../snapshots/5dfde742c77bdb0d526395291f6188fe22b47d4b7104bcd31828947e25551691/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/95b9adbe4a77b62fcbb61cd90ca87faa2bc4fa3cc2baa4b13fd5f8ac595ac9e4/contract';
import endContract from '../../snapshots/95b9adbe4a77b62fcbb61cd90ca87faa2bc4fa3cc2baa4b13fd5f8ac595ac9e4/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'post',
        column: col('expiresAt', 'timestamptz', {
          notNull: true,
          default: fn("(now() + '7 days'::interval)"),
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
