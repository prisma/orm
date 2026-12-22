#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/202f6fc359a51dd9a4369d16430d66e92efc292ee7b5fa97d56517d28230fec7/contract';
import endContract from '../../snapshots/202f6fc359a51dd9a4369d16430d66e92efc292ee7b5fa97d56517d28230fec7/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/d0c053baf6f2d7f60c92b404f3e8d239392b0dc15954681372966fe85551efaa/contract';
import startContract from '../../snapshots/d0c053baf6f2d7f60c92b404f3e8d239392b0dc15954681372966fe85551efaa/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({ schema: 'unbound', table: 'user', column: col('avatar', 'text') }),
      this.addColumn({ schema: 'unbound', table: 'user', column: col('phone', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
