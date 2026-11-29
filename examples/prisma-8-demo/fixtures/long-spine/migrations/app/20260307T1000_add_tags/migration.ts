#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/797bbf5b0dc912317e9406ff9cc4a420fa11d2805fcb4ead909a983a720db11a/contract';
import endContract from '../../snapshots/797bbf5b0dc912317e9406ff9cc4a420fa11d2805fcb4ead909a983a720db11a/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/c51896362e81d1e1de363fb38be115c29fec73f02a8f155f82823471eac072c6/contract';
import startContract from '../../snapshots/c51896362e81d1e1de363fb38be115c29fec73f02a8f155f82823471eac072c6/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.addColumn({ schema: '__unbound__', table: 'user', column: col('tags', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
