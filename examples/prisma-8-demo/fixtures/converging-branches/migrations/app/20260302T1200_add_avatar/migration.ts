#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/3f622fa0a0a52ec8efdbc1d10e041cb7c2ba120424f90b2f03ca5581756fbafc/contract';
import startContract from '../../snapshots/3f622fa0a0a52ec8efdbc1d10e041cb7c2ba120424f90b2f03ca5581756fbafc/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/17984af4f21d411a8b62ce0bf87d2efbba18e3b34b99c287c727d5575520414d/contract';
import endContract from '../../snapshots/17984af4f21d411a8b62ce0bf87d2efbba18e3b34b99c287c727d5575520414d/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.addColumn({ schema: 'unbound', table: 'user', column: col('avatar', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
