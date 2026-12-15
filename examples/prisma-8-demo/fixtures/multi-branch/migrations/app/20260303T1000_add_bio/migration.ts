#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/d2b91f00c84626cec4d0cdbba224b6a9ed943af723ab1ddda1edf00309f1b80d/contract';
import startContract from '../../snapshots/d2b91f00c84626cec4d0cdbba224b6a9ed943af723ab1ddda1edf00309f1b80d/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/d247121cd07bfb0ae3505837375263973d96bfa2790f8e54c894e859fec465af/contract';
import endContract from '../../snapshots/d247121cd07bfb0ae3505837375263973d96bfa2790f8e54c894e859fec465af/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.addColumn({ schema: 'unbound', table: 'user', column: col('bio', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
