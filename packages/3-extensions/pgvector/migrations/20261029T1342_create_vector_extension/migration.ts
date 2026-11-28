#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as End } from '../snapshots/06be3fca5f7ad79098916786c57933769d0171b83b6bad2643341ef35f02ffea/contract';
import endContract from '../snapshots/06be3fca5f7ad79098916786c57933769d0171b83b6bad2643341ef35f02ffea/contract.json' with {
  type: 'json',
};

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createSchema({ schema: 'public' }),
      this.createExtension({ schema: 'public', extension: 'vector' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
