#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/68c8c5ae193b113ced0476e4df78f15957064014e0df7feec1b72ac060e71b3f/contract';
import endContract from '../../snapshots/68c8c5ae193b113ced0476e4df78f15957064014e0df7feec1b72ac060e71b3f/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/e774846c4aacfff32e488a4955be1df8e6573dc91dcba6f5fda7483f53357f05/contract';
import startContract from '../../snapshots/e774846c4aacfff32e488a4955be1df8e6573dc91dcba6f5fda7483f53357f05/contract.json' with {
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
