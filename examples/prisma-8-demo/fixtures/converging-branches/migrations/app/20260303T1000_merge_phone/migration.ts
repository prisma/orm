#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/11d8bb15862216302d4507f3328116615725228d53158a18554b07434c96644c/contract';
import startContract from '../../snapshots/11d8bb15862216302d4507f3328116615725228d53158a18554b07434c96644c/contract.json' with {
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
      this.addColumn({ schema: '__unbound__', table: 'user', column: col('avatar', 'text') }),
      this.addColumn({ schema: '__unbound__', table: 'user', column: col('posts', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
