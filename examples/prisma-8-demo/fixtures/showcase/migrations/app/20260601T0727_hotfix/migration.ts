#!/usr/bin/env -S node
import { col, lit, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/5e96c1f1633addfa8ff1bf2fc4ae5ea8f8c7b69504069123fcc3bfa9feafb284/contract';
import endContract from '../../snapshots/5e96c1f1633addfa8ff1bf2fc4ae5ea8f8c7b69504069123fcc3bfa9feafb284/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/f0e95245360aa4c4151aac6b65d3c7cb3dc45b498147efae1a225b921e4b9eed/contract';
import startContract from '../../snapshots/f0e95245360aa4c4151aac6b65d3c7cb3dc45b498147efae1a225b921e4b9eed/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'unbound',
        table: 'account',
        column: col('verified', 'bool', { notNull: true, default: lit(true) }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
