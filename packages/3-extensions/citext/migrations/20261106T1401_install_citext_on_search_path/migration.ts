#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as End } from '../snapshots/14d7c0572b82810bc4db485ebc5a470ceea9484b85880740307c37fd8b299b49/contract';
import endContract from '../snapshots/14d7c0572b82810bc4db485ebc5a470ceea9484b85880740307c37fd8b299b49/contract.json' with {
  type: 'json',
};

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.createSchema({ schema: 'public' }), this.createExtension({ extension: 'citext' })];
  }
}

MigrationCLI.run(import.meta.url, M);
