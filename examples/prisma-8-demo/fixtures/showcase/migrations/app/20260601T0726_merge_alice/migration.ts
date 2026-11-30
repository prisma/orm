#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/9026f77b01de0d0ac31331b2e9de5e46822c5f105ee9af90c59e99ad914edea8/contract';
import endContract from '../../snapshots/9026f77b01de0d0ac31331b2e9de5e46822c5f105ee9af90c59e99ad914edea8/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/18738d992067cee6fdcb2924ef6735e7ec1c69f38860115b603515a74b24a926/contract';
import startContract from '../../snapshots/18738d992067cee6fdcb2924ef6735e7ec1c69f38860115b603515a74b24a926/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({ schema: '__unbound__', table: 'account', column: col('avatar', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
