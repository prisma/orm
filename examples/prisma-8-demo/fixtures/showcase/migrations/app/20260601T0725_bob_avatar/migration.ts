#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/71334c709b2a034bb3ec4f666c245c38d487abe85ceff61a342cba826656eaa7/contract';
import startContract from '../../snapshots/71334c709b2a034bb3ec4f666c245c38d487abe85ceff61a342cba826656eaa7/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/89819c2ac777fd7ce527924268f516f504b6be5aef3dacfb3c60bb5ba3262d9c/contract';
import endContract from '../../snapshots/89819c2ac777fd7ce527924268f516f504b6be5aef3dacfb3c60bb5ba3262d9c/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.addColumn({ schema: 'unbound', table: 'account', column: col('avatar', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
