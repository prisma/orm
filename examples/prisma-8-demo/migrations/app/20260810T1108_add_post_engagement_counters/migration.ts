#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/5dfde742c77bdb0d526395291f6188fe22b47d4b7104bcd31828947e25551691/contract';
import endContract from '../../snapshots/5dfde742c77bdb0d526395291f6188fe22b47d4b7104bcd31828947e25551691/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/b3edbb4bf1d90422d363941b90a8560007c0c6c157a554dc8665e6a32193a99e/contract';
import startContract from '../../snapshots/b3edbb4bf1d90422d363941b90a8560007c0c6c157a554dc8665e6a32193a99e/contract.json' with {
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
        column: col('impressionCount', 'int8', { codecRef: { codecId: 'pg/int8@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'post',
        column: col('reachScore', 'numeric', { codecRef: { codecId: 'pg/unboundedint@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'post',
        column: col('viewCount', 'int8', { codecRef: { codecId: 'pg/int8number@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
