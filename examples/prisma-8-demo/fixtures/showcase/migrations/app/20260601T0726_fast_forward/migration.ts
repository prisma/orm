#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/8db8d61201088ea54722404966896eed920ccf66b92879efcce97c5efc73316a/contract';
import endContract from '../../snapshots/8db8d61201088ea54722404966896eed920ccf66b92879efcce97c5efc73316a/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/26225d36dc8327595c30367ba2b49a255d3206067eefe81f8109d1a9da6faf61/contract';
import startContract from '../../snapshots/26225d36dc8327595c30367ba2b49a255d3206067eefe81f8109d1a9da6faf61/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({ schema: 'unbound', table: 'account', column: col('avatar', 'text') }),
      this.addColumn({ schema: 'unbound', table: 'account', column: col('name', 'text') }),
      this.addColumn({ schema: 'unbound', table: 'account', column: col('phone', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
