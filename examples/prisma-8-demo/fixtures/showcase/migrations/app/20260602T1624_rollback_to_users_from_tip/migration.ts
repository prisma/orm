#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/64bc11475fd6cb75d5fb2470a48dc629b8be303632c204dd6065584e00259bb2/contract';
import endContract from '../../snapshots/64bc11475fd6cb75d5fb2470a48dc629b8be303632c204dd6065584e00259bb2/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/b9316294e6f4058e1d3cbb2eb93bf77e8dd298508a11f9f79c86f43136360fdd/contract';
import startContract from '../../snapshots/b9316294e6f4058e1d3cbb2eb93bf77e8dd298508a11f9f79c86f43136360fdd/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropColumn({ schema: '__unbound__', table: 'account', column: 'avatar' }),
      this.dropColumn({ schema: '__unbound__', table: 'account', column: 'bio' }),
      this.dropColumn({ schema: '__unbound__', table: 'account', column: 'locale' }),
      this.dropColumn({ schema: '__unbound__', table: 'account', column: 'phone' }),
      this.dropColumn({ schema: '__unbound__', table: 'account', column: 'verified' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
