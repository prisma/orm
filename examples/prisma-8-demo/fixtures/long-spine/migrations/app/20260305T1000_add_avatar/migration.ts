#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/0d97a36ea3b21553ca4a634d012821419a9c5cab1e9116203d07cbc14c82924b/contract';
import startContract from '../../snapshots/0d97a36ea3b21553ca4a634d012821419a9c5cab1e9116203d07cbc14c82924b/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/e0b7f38f95cfdb7c4855d3d6750c844241c3dc4a4e30e3bde1c2f100c6ca13cb/contract';
import endContract from '../../snapshots/e0b7f38f95cfdb7c4855d3d6750c844241c3dc4a4e30e3bde1c2f100c6ca13cb/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.addColumn({ schema: 'unbound', table: 'user', column: col('avatar', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
