#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/0d97a36ea3b21553ca4a634d012821419a9c5cab1e9116203d07cbc14c82924b/contract';
import startContract from '../../snapshots/0d97a36ea3b21553ca4a634d012821419a9c5cab1e9116203d07cbc14c82924b/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/d2b91f00c84626cec4d0cdbba224b6a9ed943af723ab1ddda1edf00309f1b80d/contract';
import endContract from '../../snapshots/d2b91f00c84626cec4d0cdbba224b6a9ed943af723ab1ddda1edf00309f1b80d/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropColumn({ schema: 'unbound', table: 'user', column: 'bio' }),
      this.dropColumn({ schema: 'unbound', table: 'user', column: 'posts' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
