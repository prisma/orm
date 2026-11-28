#!/usr/bin/env -S node
import { col, lit, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/16b4b25409c37c3633fa9ab74a3039f431e44d67e5e843b5b276b404927705a7/contract';
import startContract from '../../snapshots/16b4b25409c37c3633fa9ab74a3039f431e44d67e5e843b5b276b404927705a7/contract.json' with {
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
      this.addColumn({ schema: '__unbound__', table: 'account', column: col('bio', 'text') }),
      this.addColumn({ schema: '__unbound__', table: 'account', column: col('locale', 'text') }),
      this.addColumn({ schema: '__unbound__', table: 'account', column: col('phone', 'text') }),
      this.addColumn({
        schema: '__unbound__',
        table: 'account',
        column: col('verified', 'bool', { notNull: true, default: lit(true) }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
