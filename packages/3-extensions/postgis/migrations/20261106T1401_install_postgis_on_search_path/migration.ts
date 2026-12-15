#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as End } from '../snapshots/f8dfae5efbc2dc743759647b8178393275aec011f51d684a37c3d1112c99566e/contract';
import endContract from '../snapshots/f8dfae5efbc2dc743759647b8178393275aec011f51d684a37c3d1112c99566e/contract.json' with {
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
