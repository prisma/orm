#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/8ca41194d5a609ef6437f070d25260642ed7eb33427d4b2fedc7748c09a8d9d1/contract';
import endContract from '../../snapshots/8ca41194d5a609ef6437f070d25260642ed7eb33427d4b2fedc7748c09a8d9d1/contract.json' with {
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
    return [this.addColumn({ schema: 'unbound', table: 'user', column: col('feature', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
