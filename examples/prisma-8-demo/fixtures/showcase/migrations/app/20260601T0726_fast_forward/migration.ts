#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/9026f77b01de0d0ac31331b2e9de5e46822c5f105ee9af90c59e99ad914edea8/contract';
import endContract from '../../snapshots/9026f77b01de0d0ac31331b2e9de5e46822c5f105ee9af90c59e99ad914edea8/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/d3fdabe906bf1781cd8507de6acaa7fa6804ec5534c04b5b123bbd29a158e384/contract';
import startContract from '../../snapshots/d3fdabe906bf1781cd8507de6acaa7fa6804ec5534c04b5b123bbd29a158e384/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({ schema: '__unbound__', table: 'account', column: col('avatar', 'text') }),
      this.addColumn({ schema: '__unbound__', table: 'account', column: col('name', 'text') }),
      this.addColumn({ schema: '__unbound__', table: 'account', column: col('phone', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
