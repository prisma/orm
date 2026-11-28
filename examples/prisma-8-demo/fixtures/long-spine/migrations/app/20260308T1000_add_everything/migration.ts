#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/797bbf5b0dc912317e9406ff9cc4a420fa11d2805fcb4ead909a983a720db11a/contract';
import startContract from '../../snapshots/797bbf5b0dc912317e9406ff9cc4a420fa11d2805fcb4ead909a983a720db11a/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/a0e4c3476c5fa8ce9aa00e6c403b4718161a5d06ff775f9cf14adfc0b675fd6c/contract';
import endContract from '../../snapshots/a0e4c3476c5fa8ce9aa00e6c403b4718161a5d06ff775f9cf14adfc0b675fd6c/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({ schema: '__unbound__', table: 'user', column: col('category', 'text') }),
      this.addColumn({ schema: '__unbound__', table: 'user', column: col('settings', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
