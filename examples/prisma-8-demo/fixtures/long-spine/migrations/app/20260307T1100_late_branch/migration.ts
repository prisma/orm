#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/4c5e02dc73ad2bf5d22e0736f48fad906210fd871df2e99d003e539c964281b3/contract';
import endContract from '../../snapshots/4c5e02dc73ad2bf5d22e0736f48fad906210fd871df2e99d003e539c964281b3/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/797bbf5b0dc912317e9406ff9cc4a420fa11d2805fcb4ead909a983a720db11a/contract';
import startContract from '../../snapshots/797bbf5b0dc912317e9406ff9cc4a420fa11d2805fcb4ead909a983a720db11a/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({ schema: '__unbound__', table: 'user', column: col('category', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
