#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/3f6515f22b7ccc3b8f9990dcf5d3e102298239397eafc162b0227bed2181d93d/contract';
import startContract from '../../snapshots/3f6515f22b7ccc3b8f9990dcf5d3e102298239397eafc162b0227bed2181d93d/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/8db8d61201088ea54722404966896eed920ccf66b92879efcce97c5efc73316a/contract';
import endContract from '../../snapshots/8db8d61201088ea54722404966896eed920ccf66b92879efcce97c5efc73316a/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.addColumn({ schema: 'unbound', table: 'account', column: col('avatar', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
