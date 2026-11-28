#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as End } from '../snapshots/ed091e3f6c2113d8488b1eac15933b77684d2bec75b6522a15afd4cdc96c369e/contract';
import endContract from '../snapshots/ed091e3f6c2113d8488b1eac15933b77684d2bec75b6522a15afd4cdc96c369e/contract.json' with {
  type: 'json',
};

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createSchema({ schema: 'public' }),
      this.createExtension({ schema: 'public', extension: 'pg_search' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
