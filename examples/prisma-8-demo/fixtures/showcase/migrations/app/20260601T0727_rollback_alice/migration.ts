#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/3f6515f22b7ccc3b8f9990dcf5d3e102298239397eafc162b0227bed2181d93d/contract';
import startContract from '../../snapshots/3f6515f22b7ccc3b8f9990dcf5d3e102298239397eafc162b0227bed2181d93d/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/26225d36dc8327595c30367ba2b49a255d3206067eefe81f8109d1a9da6faf61/contract';
import endContract from '../../snapshots/26225d36dc8327595c30367ba2b49a255d3206067eefe81f8109d1a9da6faf61/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropColumn({ schema: 'unbound', table: 'account', column: 'name' }),
      this.dropColumn({ schema: 'unbound', table: 'account', column: 'phone' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
