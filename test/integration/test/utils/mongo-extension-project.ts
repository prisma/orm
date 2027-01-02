import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { contractSnapshotFile } from './journey-workspace-helpers';
import type { MongoJourney } from './mongo-stored-name-journeys';

const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf-8'));

/** Ships the contract and the migrations of the project `author` to `app` as its extension. */
export function writeExtension(app: MongoJourney, author: MongoJourney): void {
  const migrationsDir = join(author.ctx.testDir, 'migrations/app');
  const migrations = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d/.test(entry.name))
    .map(({ name: dirName }) => {
      const metadata = readJson(join(migrationsDir, dirName, 'migration.json'));
      return {
        dirName,
        metadata,
        ops: readJson(join(migrationsDir, dirName, 'ops.json')),
        endContractJson: readJson(
          contractSnapshotFile(author.ctx.testDir, metadata.to, 'contract.json'),
        ),
      };
    });
  const contractJson = readJson(join(author.ctx.outputDir, 'contract.json'));
  const headRef = { formatVersion: 1, hash: contractJson.storage.storageHash, invariants: [] };
  writeFileSync(
    join(app.ctx.testDir, 'extension.json'),
    JSON.stringify({ contractJson, migrations, headRef }),
  );
}
