#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/5e96c1f1633addfa8ff1bf2fc4ae5ea8f8c7b69504069123fcc3bfa9feafb284/contract';
import startContract from '../../snapshots/5e96c1f1633addfa8ff1bf2fc4ae5ea8f8c7b69504069123fcc3bfa9feafb284/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/71334c709b2a034bb3ec4f666c245c38d487abe85ceff61a342cba826656eaa7/contract';
import endContract from '../../snapshots/71334c709b2a034bb3ec4f666c245c38d487abe85ceff61a342cba826656eaa7/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropColumn({ schema: 'unbound', table: 'account', column: 'avatar' }),
      this.dropColumn({ schema: 'unbound', table: 'account', column: 'bio' }),
      this.dropColumn({ schema: 'unbound', table: 'account', column: 'locale' }),
      this.dropColumn({ schema: 'unbound', table: 'account', column: 'phone' }),
      this.dropColumn({ schema: 'unbound', table: 'account', column: 'verified' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
