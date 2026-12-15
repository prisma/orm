#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as End } from '../snapshots/50b97213ed6c56e11415078236ac92894f65e8098531ca7deea1e1655a6d5205/contract';
import endContract from '../snapshots/50b97213ed6c56e11415078236ac92894f65e8098531ca7deea1e1655a6d5205/contract.json' with {
  type: 'json',
};

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.createSchema({ schema: 'public' }), this.createExtension({ extension: 'citext' })];
  }
}

MigrationCLI.run(import.meta.url, M);
