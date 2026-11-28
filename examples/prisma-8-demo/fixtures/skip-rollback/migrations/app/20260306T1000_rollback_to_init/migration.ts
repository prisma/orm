#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/cbd387d2126b95371c803073feec6516c0b4b735d50ea8a781f330d837b8d49c/contract';
import startContract from '../../snapshots/cbd387d2126b95371c803073feec6516c0b4b735d50ea8a781f330d837b8d49c/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/f05df9c56459df6ec5537920264436011470ab040f850cbdecc9bf929527ca6c/contract';
import endContract from '../../snapshots/f05df9c56459df6ec5537920264436011470ab040f850cbdecc9bf929527ca6c/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropColumn({ schema: '__unbound__', table: 'user', column: 'bio' }),
      this.dropColumn({ schema: '__unbound__', table: 'user', column: 'phone' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
