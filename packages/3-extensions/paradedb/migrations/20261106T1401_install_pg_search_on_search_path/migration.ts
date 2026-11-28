#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as End } from '../snapshots/6640f77ac5c9486512863eceb9d99d4f60f2d21ca29385c62c7744d901b0a3c7/contract';
import endContract from '../snapshots/6640f77ac5c9486512863eceb9d99d4f60f2d21ca29385c62c7744d901b0a3c7/contract.json' with {
  type: 'json',
};

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createSchema({ schema: 'public' }),
      this.createExtension({ extension: 'pg_search' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
