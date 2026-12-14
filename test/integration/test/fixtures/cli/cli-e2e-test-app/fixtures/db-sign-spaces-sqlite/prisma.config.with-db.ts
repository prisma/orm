import { defineConfig as ormConfig, sqlite3_38, sqliteDriver } from '@internal/sqlite/config';
import { definePrismaConfig } from '@prisma/cli-engine';
import testSqliteSpaceExtension from '../../../../contract-space-fixture/sqlite';

// An app contract beside one contract-space extension, on SQLite. Used by
// the `db sign` journeys that re-sign both spaces at once.
export default definePrismaConfig({
  orm: ormConfig({
    contract: { path: './contract.prisma', requiredCapabilities: [...sqlite3_38, ...sqliteDriver] },
    output: 'output',
    extensions: [testSqliteSpaceExtension],
    db: { connection: '{{DB_PATH}}' },
    migrations: { dir: 'migrations' },
  }),
});
