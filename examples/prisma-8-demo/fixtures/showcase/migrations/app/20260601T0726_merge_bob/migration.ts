#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/16b4b25409c37c3633fa9ab74a3039f431e44d67e5e843b5b276b404927705a7/contract';
import startContract from '../../snapshots/16b4b25409c37c3633fa9ab74a3039f431e44d67e5e843b5b276b404927705a7/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/9026f77b01de0d0ac31331b2e9de5e46822c5f105ee9af90c59e99ad914edea8/contract';
import endContract from '../../snapshots/9026f77b01de0d0ac31331b2e9de5e46822c5f105ee9af90c59e99ad914edea8/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({ schema: '__unbound__', table: 'account', column: col('phone', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
