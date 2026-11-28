#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/98e6765a937c994694dd3c2906a5e30fd47b293976f08f981df6b390ca8f764f/contract';
import endContract from '../../snapshots/98e6765a937c994694dd3c2906a5e30fd47b293976f08f981df6b390ca8f764f/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/ba63d876cd6bc6281bb7b18046f633f08ff2bcbac0f279173ffb2e9d64be3b1a/contract';
import startContract from '../../snapshots/ba63d876cd6bc6281bb7b18046f633f08ff2bcbac0f279173ffb2e9d64be3b1a/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({ schema: '__unbound__', table: 'account', column: col('locale', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
