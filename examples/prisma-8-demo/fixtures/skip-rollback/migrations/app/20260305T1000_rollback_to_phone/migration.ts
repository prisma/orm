#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/11d8bb15862216302d4507f3328116615725228d53158a18554b07434c96644c/contract';
import endContract from '../../snapshots/11d8bb15862216302d4507f3328116615725228d53158a18554b07434c96644c/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/052efa1d64d65fcfc3d420eb4565151cdbc6cc00d9710e1471347020330b2e02/contract';
import startContract from '../../snapshots/052efa1d64d65fcfc3d420eb4565151cdbc6cc00d9710e1471347020330b2e02/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropColumn({ schema: '__unbound__', table: 'user', column: 'bio' }),
      this.dropColumn({ schema: '__unbound__', table: 'user', column: 'posts' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
