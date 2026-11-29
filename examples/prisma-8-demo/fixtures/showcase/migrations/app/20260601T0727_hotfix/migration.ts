#!/usr/bin/env -S node
import { col, lit, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/98e6765a937c994694dd3c2906a5e30fd47b293976f08f981df6b390ca8f764f/contract';
import startContract from '../../snapshots/98e6765a937c994694dd3c2906a5e30fd47b293976f08f981df6b390ca8f764f/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/b9316294e6f4058e1d3cbb2eb93bf77e8dd298508a11f9f79c86f43136360fdd/contract';
import endContract from '../../snapshots/b9316294e6f4058e1d3cbb2eb93bf77e8dd298508a11f9f79c86f43136360fdd/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: '__unbound__',
        table: 'account',
        column: col('verified', 'bool', { notNull: true, default: lit(true) }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
