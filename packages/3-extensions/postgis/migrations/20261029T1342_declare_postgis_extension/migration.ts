#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as Start } from '../snapshots/0cc9fd1e768ae2bed8508dec1b3b4557b532fbe5b0e22a161ae4925c214ac2df/contract';
import startContract from '../snapshots/0cc9fd1e768ae2bed8508dec1b3b4557b532fbe5b0e22a161ae4925c214ac2df/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../snapshots/c8b738c6ac989804dc38bbf1cafb83394dc63a63fd30fd6c5938c1cd436d61cd/contract';
import endContract from '../snapshots/c8b738c6ac989804dc38bbf1cafb83394dc63a63fd30fd6c5938c1cd436d61cd/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.createExtension({ schema: 'public', extension: 'postgis' })];
  }
}

MigrationCLI.run(import.meta.url, M);
