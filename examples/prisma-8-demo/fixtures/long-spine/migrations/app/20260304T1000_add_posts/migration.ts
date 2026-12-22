#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/0d97a36ea3b21553ca4a634d012821419a9c5cab1e9116203d07cbc14c82924b/contract';
import endContract from '../../snapshots/0d97a36ea3b21553ca4a634d012821419a9c5cab1e9116203d07cbc14c82924b/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/d247121cd07bfb0ae3505837375263973d96bfa2790f8e54c894e859fec465af/contract';
import startContract from '../../snapshots/d247121cd07bfb0ae3505837375263973d96bfa2790f8e54c894e859fec465af/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.addColumn({ schema: 'unbound', table: 'user', column: col('posts', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
