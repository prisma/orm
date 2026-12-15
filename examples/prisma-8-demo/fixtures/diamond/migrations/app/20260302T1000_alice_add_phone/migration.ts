#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/3f622fa0a0a52ec8efdbc1d10e041cb7c2ba120424f90b2f03ca5581756fbafc/contract';
import startContract from '../../snapshots/3f622fa0a0a52ec8efdbc1d10e041cb7c2ba120424f90b2f03ca5581756fbafc/contract.json' with {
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
    return [this.addColumn({ schema: 'unbound', table: 'user', column: col('phone', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
