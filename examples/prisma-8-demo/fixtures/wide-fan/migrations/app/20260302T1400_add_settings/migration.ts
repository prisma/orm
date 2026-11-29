#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/dd8b1c683322036856a371040ede703362e6bf9e6ebdcfc9bcacb167e6181e11/contract';
import endContract from '../../snapshots/dd8b1c683322036856a371040ede703362e6bf9e6ebdcfc9bcacb167e6181e11/contract.json' with {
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
      this.addColumn({ schema: '__unbound__', table: 'user', column: col('settings', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
