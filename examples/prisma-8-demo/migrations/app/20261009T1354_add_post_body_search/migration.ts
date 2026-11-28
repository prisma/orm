#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/e774846c4aacfff32e488a4955be1df8e6573dc91dcba6f5fda7483f53357f05/contract';
import endContract from '../../snapshots/e774846c4aacfff32e488a4955be1df8e6573dc91dcba6f5fda7483f53357f05/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/f7b0d3b6015f8515fa28d205aa477bf2c37af102bc20bcb9636a2d79465214cf/contract';
import startContract from '../../snapshots/f7b0d3b6015f8515fa28d205aa477bf2c37af102bc20bcb9636a2d79465214cf/contract.json' with {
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
        column: col('body', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'post',
        index: 'post_search_f03270be',
        expression: `(setweight(to_tsvector('english', coalesce("title", '')), 'A') || setweight(to_tsvector('english', coalesce("body", '')), 'B'))`,
        extras: { type: 'gin' },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
