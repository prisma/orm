#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/8c9ba38ec100401dc4f9b8a9f935d30c34553cc9464ce0d38f19b78f13ad5683/contract';
import startContract from '../../snapshots/8c9ba38ec100401dc4f9b8a9f935d30c34553cc9464ce0d38f19b78f13ad5683/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/dd956c84d8f6ed73482d67743e1f549fe39eaaf2dc87eabecb3057c6ab9b47dd/contract';
import endContract from '../../snapshots/dd956c84d8f6ed73482d67743e1f549fe39eaaf2dc87eabecb3057c6ab9b47dd/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({ schema: '__unbound__', table: 'widget', column: col('count', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
