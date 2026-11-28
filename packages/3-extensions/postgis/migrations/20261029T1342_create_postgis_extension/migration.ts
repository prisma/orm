#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as End } from '../snapshots/c8b738c6ac989804dc38bbf1cafb83394dc63a63fd30fd6c5938c1cd436d61cd/contract';
import endContract from '../snapshots/c8b738c6ac989804dc38bbf1cafb83394dc63a63fd30fd6c5938c1cd436d61cd/contract.json' with {
  type: 'json',
};

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createSchema({ schema: 'public' }),
      this.createExtension({ schema: 'public', extension: 'postgis' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
