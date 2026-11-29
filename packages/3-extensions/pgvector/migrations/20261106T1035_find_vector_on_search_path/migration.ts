#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as Start } from '../snapshots/06be3fca5f7ad79098916786c57933769d0171b83b6bad2643341ef35f02ffea/contract';
import startContract from '../snapshots/06be3fca5f7ad79098916786c57933769d0171b83b6bad2643341ef35f02ffea/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../snapshots/ef0dfdfe01e7b138787218693f30ecd01f3152890ea31a60c5b2d92b7b3f48dd/contract';
import endContract from '../snapshots/ef0dfdfe01e7b138787218693f30ecd01f3152890ea31a60c5b2d92b7b3f48dd/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [];
  }
}

MigrationCLI.run(import.meta.url, M);
