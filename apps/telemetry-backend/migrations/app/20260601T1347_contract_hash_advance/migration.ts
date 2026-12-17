#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration {
  override describe() {
    return {
      from: 'dd254567cfa1d8d92dc84ba6b5da83fd1610db7eb85adf83da58985dda6c180b',
      to: 'f8cf5ef0c56e27d5cb0245a1f69c315ae41e90e54e5db7c2ac38eca8f5affd6c',
    };
  }

  override get operations() {
    return [];
  }
}

MigrationCLI.run(import.meta.url, M);
