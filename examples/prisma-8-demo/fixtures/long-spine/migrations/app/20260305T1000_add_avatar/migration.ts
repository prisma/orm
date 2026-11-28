#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/1a21525f5d1e22b5371b9919cd8fc31bf3df80aa518e072a4afcd2f288de14d0/contract';
import endContract from '../../snapshots/1a21525f5d1e22b5371b9919cd8fc31bf3df80aa518e072a4afcd2f288de14d0/contract.json' with {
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
      this.addColumn({ schema: '__unbound__', table: 'user', column: col('avatar', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
