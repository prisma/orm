#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/dff90ecf54615c8f3d58504feef6e4fadab95af65dfc3714e067e605ba88d31d/contract';
import endContract from '../../snapshots/dff90ecf54615c8f3d58504feef6e4fadab95af65dfc3714e067e605ba88d31d/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/e3084deeb684c3f7c6d4fb7e4631faf65531b057faae1e8e295925c1523c0924/contract';
import startContract from '../../snapshots/e3084deeb684c3f7c6d4fb7e4631faf65531b057faae1e8e295925c1523c0924/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({ schema: '__unbound__', table: 'user', column: col('avatar', 'text') }),
      this.addColumn({ schema: '__unbound__', table: 'user', column: col('phone', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
