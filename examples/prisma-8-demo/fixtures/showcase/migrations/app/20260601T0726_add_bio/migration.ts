#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/8db8d61201088ea54722404966896eed920ccf66b92879efcce97c5efc73316a/contract';
import startContract from '../../snapshots/8db8d61201088ea54722404966896eed920ccf66b92879efcce97c5efc73316a/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/9270e2efa49cf8d19ce57c892561033c21cddaa7832d940504c9470066388032/contract';
import endContract from '../../snapshots/9270e2efa49cf8d19ce57c892561033c21cddaa7832d940504c9470066388032/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.addColumn({ schema: 'unbound', table: 'account', column: col('bio', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
