import { createIndex, Migration, MigrationCLI } from '@prisma/orm-mongo/target/migration';
import type { Contract as End } from '../../snapshots/106b88ab7d47be98be5549e0b9a562a2a0db75673d3dc2de31db007f57a3c383/contract';
import endContract from '../../snapshots/106b88ab7d47be98be5549e0b9a562a2a0db75673d3dc2de31db007f57a3c383/contract.json' with {
  type: 'json',
};

class InitialMigration extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [createIndex('users', [{ field: 'email', direction: 1 }], { unique: true })];
  }
}

export default InitialMigration;
MigrationCLI.run(import.meta.url, InitialMigration);
