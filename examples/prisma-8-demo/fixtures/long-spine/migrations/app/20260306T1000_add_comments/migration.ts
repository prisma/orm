#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/1a21525f5d1e22b5371b9919cd8fc31bf3df80aa518e072a4afcd2f288de14d0/contract';
import startContract from '../../snapshots/1a21525f5d1e22b5371b9919cd8fc31bf3df80aa518e072a4afcd2f288de14d0/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/c51896362e81d1e1de363fb38be115c29fec73f02a8f155f82823471eac072c6/contract';
import endContract from '../../snapshots/c51896362e81d1e1de363fb38be115c29fec73f02a8f155f82823471eac072c6/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({ schema: '__unbound__', table: 'user', column: col('comments', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
