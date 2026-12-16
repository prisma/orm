#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as End } from '../snapshots/c813e7b2ab6a2be80a4828441d01e59862909c202cb5a5c664690c3ce56533e9/contract';
import endContract from '../snapshots/c813e7b2ab6a2be80a4828441d01e59862909c202cb5a5c664690c3ce56533e9/contract.json' with {
  type: 'json',
};

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.createSchema({ schema: 'public' }), this.createExtension({ extension: 'vector' })];
  }
}

MigrationCLI.run(import.meta.url, M);
