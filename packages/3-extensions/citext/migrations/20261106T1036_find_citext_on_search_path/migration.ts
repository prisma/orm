#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as End } from '../snapshots/14d7c0572b82810bc4db485ebc5a470ceea9484b85880740307c37fd8b299b49/contract';
import endContract from '../snapshots/14d7c0572b82810bc4db485ebc5a470ceea9484b85880740307c37fd8b299b49/contract.json' with {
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
