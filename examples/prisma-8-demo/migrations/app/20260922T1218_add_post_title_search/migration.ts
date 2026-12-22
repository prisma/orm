#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/95b9adbe4a77b62fcbb61cd90ca87faa2bc4fa3cc2baa4b13fd5f8ac595ac9e4/contract';
import startContract from '../../snapshots/95b9adbe4a77b62fcbb61cd90ca87faa2bc4fa3cc2baa4b13fd5f8ac595ac9e4/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/f7b0d3b6015f8515fa28d205aa477bf2c37af102bc20bcb9636a2d79465214cf/contract';
import endContract from '../../snapshots/f7b0d3b6015f8515fa28d205aa477bf2c37af102bc20bcb9636a2d79465214cf/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createIndex({
        schema: 'public',
        table: 'post',
        index: 'post_title_search_e0dd1131',
        expression: 'to_tsvector(\'english\', "title")',
        extras: { type: 'gin' },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
