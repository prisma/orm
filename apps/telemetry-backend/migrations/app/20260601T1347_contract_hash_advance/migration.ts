#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration {
  override describe() {
    return {
      from: 'c362aaaae16293f5176500fddf88b9f7b9e44755cf853f235b682e9a1ccd4eaf',
      to: 'f8cf5ef0c56e27d5cb0245a1f69c315ae41e90e54e5db7c2ac38eca8f5affd6c',
    };
  }

  override get operations() {
    return [];
  }
}

MigrationCLI.run(import.meta.url, M);
