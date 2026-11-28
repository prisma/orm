#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as End } from '../snapshots/335329ef9d5ce10313f1cae729306a3a724efc757a1fa887fac6c09404ff59ed/contract';
import endContract from '../snapshots/335329ef9d5ce10313f1cae729306a3a724efc757a1fa887fac6c09404ff59ed/contract.json' with {
  type: 'json',
};

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createSchema({ schema: 'public' }),
      this.createExtension({ schema: 'public', extension: 'citext' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
