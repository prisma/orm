#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/9026f77b01de0d0ac31331b2e9de5e46822c5f105ee9af90c59e99ad914edea8/contract';
import startContract from '../../snapshots/9026f77b01de0d0ac31331b2e9de5e46822c5f105ee9af90c59e99ad914edea8/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/ba63d876cd6bc6281bb7b18046f633f08ff2bcbac0f279173ffb2e9d64be3b1a/contract';
import endContract from '../../snapshots/ba63d876cd6bc6281bb7b18046f633f08ff2bcbac0f279173ffb2e9d64be3b1a/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({ schema: '__unbound__', table: 'account', column: col('bio', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
