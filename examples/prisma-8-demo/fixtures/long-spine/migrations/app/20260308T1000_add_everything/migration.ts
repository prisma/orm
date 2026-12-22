#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/4abfd9e81d99e54b94f75f4aa4135dadbc6aaecf83c13f306995f8d027e87f0c/contract';
import startContract from '../../snapshots/4abfd9e81d99e54b94f75f4aa4135dadbc6aaecf83c13f306995f8d027e87f0c/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/03b9a0c5716a171a0d86cbe0c30b4a2c51b3d4e6d77fb2f11396de2757e555e2/contract';
import endContract from '../../snapshots/03b9a0c5716a171a0d86cbe0c30b4a2c51b3d4e6d77fb2f11396de2757e555e2/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({ schema: 'unbound', table: 'user', column: col('category', 'text') }),
      this.addColumn({ schema: 'unbound', table: 'user', column: col('settings', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
