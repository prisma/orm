#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/b5a7a08b80abd69cfb9bc77bfcac7cbb41e6cd1ddc412bc2b504bd213a597a5d/contract';
import startContract from '../../snapshots/b5a7a08b80abd69cfb9bc77bfcac7cbb41e6cd1ddc412bc2b504bd213a597a5d/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/dff90ecf54615c8f3d58504feef6e4fadab95af65dfc3714e067e605ba88d31d/contract';
import endContract from '../../snapshots/dff90ecf54615c8f3d58504feef6e4fadab95af65dfc3714e067e605ba88d31d/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({ schema: '__unbound__', table: 'user', column: col('phone', 'text') }),
      this.addColumn({ schema: '__unbound__', table: 'user', column: col('posts', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
