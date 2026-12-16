#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/3f622fa0a0a52ec8efdbc1d10e041cb7c2ba120424f90b2f03ca5581756fbafc/contract';
import endContract from '../../snapshots/3f622fa0a0a52ec8efdbc1d10e041cb7c2ba120424f90b2f03ca5581756fbafc/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/d247121cd07bfb0ae3505837375263973d96bfa2790f8e54c894e859fec465af/contract';
import startContract from '../../snapshots/d247121cd07bfb0ae3505837375263973d96bfa2790f8e54c894e859fec465af/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropColumn({ schema: 'unbound', table: 'user', column: 'bio' }),
      this.dropColumn({ schema: 'unbound', table: 'user', column: 'phone' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
