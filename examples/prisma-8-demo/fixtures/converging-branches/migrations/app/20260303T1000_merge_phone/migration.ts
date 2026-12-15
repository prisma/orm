#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/202f6fc359a51dd9a4369d16430d66e92efc292ee7b5fa97d56517d28230fec7/contract';
import endContract from '../../snapshots/202f6fc359a51dd9a4369d16430d66e92efc292ee7b5fa97d56517d28230fec7/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/d2b91f00c84626cec4d0cdbba224b6a9ed943af723ab1ddda1edf00309f1b80d/contract';
import startContract from '../../snapshots/d2b91f00c84626cec4d0cdbba224b6a9ed943af723ab1ddda1edf00309f1b80d/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({ schema: 'unbound', table: 'user', column: col('avatar', 'text') }),
      this.addColumn({ schema: 'unbound', table: 'user', column: col('posts', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
