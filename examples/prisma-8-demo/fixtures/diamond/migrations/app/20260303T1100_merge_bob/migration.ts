#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/17984af4f21d411a8b62ce0bf87d2efbba18e3b34b99c287c727d5575520414d/contract';
import startContract from '../../snapshots/17984af4f21d411a8b62ce0bf87d2efbba18e3b34b99c287c727d5575520414d/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/b15aa67e0938dae8a0614cab7d720ccc896ade5a5caf7eee48eb1eef90f5fae4/contract';
import endContract from '../../snapshots/b15aa67e0938dae8a0614cab7d720ccc896ade5a5caf7eee48eb1eef90f5fae4/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.addColumn({ schema: 'unbound', table: 'user', column: col('phone', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
