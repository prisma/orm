#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/3f6515f22b7ccc3b8f9990dcf5d3e102298239397eafc162b0227bed2181d93d/contract';
import endContract from '../../snapshots/3f6515f22b7ccc3b8f9990dcf5d3e102298239397eafc162b0227bed2181d93d/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/71334c709b2a034bb3ec4f666c245c38d487abe85ceff61a342cba826656eaa7/contract';
import startContract from '../../snapshots/71334c709b2a034bb3ec4f666c245c38d487abe85ceff61a342cba826656eaa7/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.addColumn({ schema: 'unbound', table: 'account', column: col('phone', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
