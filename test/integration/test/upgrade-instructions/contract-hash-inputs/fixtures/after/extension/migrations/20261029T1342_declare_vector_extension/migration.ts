#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as Start } from '../snapshots/9b6222c72679e44d63da5530c9f7bf673a409bc08bfa8033374c6d0ae3c55086/contract';
import startContract from '../snapshots/9b6222c72679e44d63da5530c9f7bf673a409bc08bfa8033374c6d0ae3c55086/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../snapshots/06be3fca5f7ad79098916786c57933769d0171b83b6bad2643341ef35f02ffea/contract';
import endContract from '../snapshots/06be3fca5f7ad79098916786c57933769d0171b83b6bad2643341ef35f02ffea/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.createExtension({ schema: 'public', extension: 'vector' })];
  }
}

MigrationCLI.run(import.meta.url, M);
