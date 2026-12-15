#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as End } from '../snapshots/50b97213ed6c56e11415078236ac92894f65e8098531ca7deea1e1655a6d5205/contract';
import endContract from '../snapshots/50b97213ed6c56e11415078236ac92894f65e8098531ca7deea1e1655a6d5205/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../snapshots/335329ef9d5ce10313f1cae729306a3a724efc757a1fa887fac6c09404ff59ed/contract';
import startContract from '../snapshots/335329ef9d5ce10313f1cae729306a3a724efc757a1fa887fac6c09404ff59ed/contract.json' with {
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
