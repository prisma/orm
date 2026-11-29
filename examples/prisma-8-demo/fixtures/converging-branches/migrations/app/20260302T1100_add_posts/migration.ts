#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/e3084deeb684c3f7c6d4fb7e4631faf65531b057faae1e8e295925c1523c0924/contract';
import endContract from '../../snapshots/e3084deeb684c3f7c6d4fb7e4631faf65531b057faae1e8e295925c1523c0924/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/f05df9c56459df6ec5537920264436011470ab040f850cbdecc9bf929527ca6c/contract';
import startContract from '../../snapshots/f05df9c56459df6ec5537920264436011470ab040f850cbdecc9bf929527ca6c/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.addColumn({ schema: '__unbound__', table: 'user', column: col('posts', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
