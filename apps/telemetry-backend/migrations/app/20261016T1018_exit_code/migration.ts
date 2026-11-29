#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/de4f79d3dfca7c6e2e7b4f66347328fa6786b19678248e875af1be8f9f709a0a/contract';
import endContract from '../../snapshots/de4f79d3dfca7c6e2e7b4f66347328fa6786b19678248e875af1be8f9f709a0a/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/f8cf5ef0c56e27d5cb0245a1f69c315ae41e90e54e5db7c2ac38eca8f5affd6c/contract';
import startContract from '../../snapshots/f8cf5ef0c56e27d5cb0245a1f69c315ae41e90e54e5db7c2ac38eca8f5affd6c/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'telemetry_event',
        column: col('exitCode', 'int4'),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
