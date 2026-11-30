#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/18738d992067cee6fdcb2924ef6735e7ec1c69f38860115b603515a74b24a926/contract';
import startContract from '../../snapshots/18738d992067cee6fdcb2924ef6735e7ec1c69f38860115b603515a74b24a926/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/d3fdabe906bf1781cd8507de6acaa7fa6804ec5534c04b5b123bbd29a158e384/contract';
import endContract from '../../snapshots/d3fdabe906bf1781cd8507de6acaa7fa6804ec5534c04b5b123bbd29a158e384/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropColumn({ schema: '__unbound__', table: 'account', column: 'name' }),
      this.dropColumn({ schema: '__unbound__', table: 'account', column: 'phone' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
