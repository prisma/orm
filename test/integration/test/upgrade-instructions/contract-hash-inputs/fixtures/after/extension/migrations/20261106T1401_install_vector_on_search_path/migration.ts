#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as End } from '../snapshots/ef0dfdfe01e7b138787218693f30ecd01f3152890ea31a60c5b2d92b7b3f48dd/contract';
import endContract from '../snapshots/ef0dfdfe01e7b138787218693f30ecd01f3152890ea31a60c5b2d92b7b3f48dd/contract.json' with {
  type: 'json',
};

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.createSchema({ schema: 'public' }), this.createExtension({ extension: 'vector' })];
  }
}

MigrationCLI.run(import.meta.url, M);
