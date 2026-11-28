#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/606ef0129addf6cc29889ecf5db48d30485fe6f6ac8afe9cd0ec184b67b96dd9/contract';
import endContract from '../../snapshots/606ef0129addf6cc29889ecf5db48d30485fe6f6ac8afe9cd0ec184b67b96dd9/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/f05df9c56459df6ec5537920264436011470ab040f850cbdecc9bf929527ca6c/contract';
import startContract from '../../snapshots/f05df9c56459df6ec5537920264436011470ab040f850cbdecc9bf929527ca6c/contract.json' with {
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
