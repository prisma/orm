#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/04631f71515ac3cd08a09ef40f5e12f7294cea0b0a733af570d1efada4b7fb73/contract';
import endContract from '../../snapshots/04631f71515ac3cd08a09ef40f5e12f7294cea0b0a733af570d1efada4b7fb73/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/cbd387d2126b95371c803073feec6516c0b4b735d50ea8a781f330d837b8d49c/contract';
import startContract from '../../snapshots/cbd387d2126b95371c803073feec6516c0b4b735d50ea8a781f330d837b8d49c/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({ schema: '__unbound__', table: 'user', column: col('feature', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
