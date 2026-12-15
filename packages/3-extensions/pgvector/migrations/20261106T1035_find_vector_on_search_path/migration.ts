#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as Start } from '../snapshots/06be3fca5f7ad79098916786c57933769d0171b83b6bad2643341ef35f02ffea/contract';
import startContract from '../snapshots/06be3fca5f7ad79098916786c57933769d0171b83b6bad2643341ef35f02ffea/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../snapshots/c813e7b2ab6a2be80a4828441d01e59862909c202cb5a5c664690c3ce56533e9/contract';
import endContract from '../snapshots/c813e7b2ab6a2be80a4828441d01e59862909c202cb5a5c664690c3ce56533e9/contract.json' with {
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
