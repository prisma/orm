#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as Start } from '../snapshots/c8b738c6ac989804dc38bbf1cafb83394dc63a63fd30fd6c5938c1cd436d61cd/contract';
import startContract from '../snapshots/c8b738c6ac989804dc38bbf1cafb83394dc63a63fd30fd6c5938c1cd436d61cd/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../snapshots/d0532f55e658eb96bc3a3b8d60dfbc43d62ca19a98c180dcd36f57e55fc54f46/contract';
import endContract from '../snapshots/d0532f55e658eb96bc3a3b8d60dfbc43d62ca19a98c180dcd36f57e55fc54f46/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [];
  }
}

MigrationCLI.run(import.meta.url, M);
