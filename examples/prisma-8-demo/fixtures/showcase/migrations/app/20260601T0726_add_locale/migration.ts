#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/9270e2efa49cf8d19ce57c892561033c21cddaa7832d940504c9470066388032/contract';
import startContract from '../../snapshots/9270e2efa49cf8d19ce57c892561033c21cddaa7832d940504c9470066388032/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/f0e95245360aa4c4151aac6b65d3c7cb3dc45b498147efae1a225b921e4b9eed/contract';
import endContract from '../../snapshots/f0e95245360aa4c4151aac6b65d3c7cb3dc45b498147efae1a225b921e4b9eed/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.addColumn({ schema: 'unbound', table: 'account', column: col('locale', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
