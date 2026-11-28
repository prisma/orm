#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as End } from '../snapshots/d0532f55e658eb96bc3a3b8d60dfbc43d62ca19a98c180dcd36f57e55fc54f46/contract';
import endContract from '../snapshots/d0532f55e658eb96bc3a3b8d60dfbc43d62ca19a98c180dcd36f57e55fc54f46/contract.json' with {
  type: 'json',
};

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createSchema({ schema: 'public' }),
      this.createExtension({ extension: 'postgis' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
