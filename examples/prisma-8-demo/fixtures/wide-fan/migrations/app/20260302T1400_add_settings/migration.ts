#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/3f622fa0a0a52ec8efdbc1d10e041cb7c2ba120424f90b2f03ca5581756fbafc/contract';
import startContract from '../../snapshots/3f622fa0a0a52ec8efdbc1d10e041cb7c2ba120424f90b2f03ca5581756fbafc/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/bf4dcfea05cddbb8be784ed65b67b79dd534481f225021623ecac366e5232bfc/contract';
import endContract from '../../snapshots/bf4dcfea05cddbb8be784ed65b67b79dd534481f225021623ecac366e5232bfc/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.addColumn({ schema: 'unbound', table: 'user', column: col('settings', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
