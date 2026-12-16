#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/202f6fc359a51dd9a4369d16430d66e92efc292ee7b5fa97d56517d28230fec7/contract';
import endContract from '../../snapshots/202f6fc359a51dd9a4369d16430d66e92efc292ee7b5fa97d56517d28230fec7/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/17984af4f21d411a8b62ce0bf87d2efbba18e3b34b99c287c727d5575520414d/contract';
import startContract from '../../snapshots/17984af4f21d411a8b62ce0bf87d2efbba18e3b34b99c287c727d5575520414d/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({ schema: 'unbound', table: 'user', column: col('phone', 'text') }),
      this.addColumn({ schema: 'unbound', table: 'user', column: col('posts', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
